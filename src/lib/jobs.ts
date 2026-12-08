import { api, ApiError, type Job, type JobAccepted, type Started } from "./api";

// A background job that finished as "failed". `code` is the backend's reason, e.g.
// "not_found" or "upstream_timeout" (see app/tasks/runner.py).
export class JobError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Listener = (job: Job) => void;

// Waiters by job id. One shared GET /jobs/stream connection feeds them all while any
// are waiting; each waiter also polls GET /jobs/{id}, quickly when the stream isn't up
// (signed out, Redis down) and rarely as a safety net when it is.
const listeners = new Map<string, Set<Listener>>();
let stream: AbortController | null = null;
let streamLive = false;
let closeTimer: ReturnType<typeof setTimeout> | undefined;

const RECONNECT_MS = 5000;
// Keep the stream open briefly after the last waiter, so jobs started back to back
// (one per album) share a connection.
const LINGER_MS = 10000;

function notify(job: Job) {
  listeners.get(job.id)?.forEach((listener) => listener(job));
}

function openStream() {
  clearTimeout(closeTimer);
  if (stream) return;
  const controller = new AbortController();
  stream = controller;
  api
    .streamJobs(notify, controller.signal, () => {
      streamLive = true;
    })
    .catch(() => {
      // Signed out or stream unavailable: polling carries on alone.
    })
    .finally(() => {
      streamLive = false;
      if (stream !== controller) return;
      stream = null;
      if (!controller.signal.aborted && listeners.size > 0) {
        setTimeout(() => listeners.size > 0 && openStream(), RECONNECT_MS);
      }
    });
}

function closeStreamWhenIdle() {
  if (listeners.size > 0) return;
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    if (listeners.size === 0 && stream) {
      stream.abort();
      stream = null;
    }
  }, LINGER_MS);
}

function pollDelay(attempt: number): number {
  if (streamLive) return 10000;
  return Math.min(1000 * 1.5 ** attempt, 5000);
}

// Resolves with the finished job when it succeeds; rejects with a JobError when it
// fails, or an AbortError if `signal` aborts first. onUpdate sees each progress update.
export function waitForJob(
  accepted: JobAccepted,
  options: { onUpdate?: (job: Job) => void; signal?: AbortSignal } = {},
): Promise<Job> {
  const { onUpdate, signal } = options;
  const id = accepted.job_id;

  return new Promise<Job>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    let settled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function cleanup() {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const waiters = listeners.get(id);
      waiters?.delete(onJob);
      if (waiters?.size === 0) listeners.delete(id);
      closeStreamWhenIdle();
    }

    function onJob(job: Job) {
      if (settled) return;
      onUpdate?.(job);
      if (job.status === "succeeded") {
        cleanup();
        resolve(job);
      } else if (job.status === "failed") {
        cleanup();
        const code = typeof job.result?.code === "string" ? job.result.code : "internal";
        reject(new JobError(code, job.error ?? "Job failed"));
      }
    }

    function onAbort() {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    }

    function poll() {
      api
        .getJob(id)
        .then(onJob, (error: unknown) => {
          // Gone (or not ours): it will never finish from our point of view.
          if (error instanceof ApiError && error.status === 404 && !settled) {
            cleanup();
            reject(new JobError("not_found", "Job not found"));
          }
          // Anything else is transient: try again on the next tick.
        })
        .finally(() => {
          if (!settled) timer = setTimeout(poll, pollDelay(attempt++));
        });
    }

    signal?.addEventListener("abort", onAbort);
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id)!.add(onJob);
    openStream();

    // Already finished (e.g. the backend runs jobs inline with JOBS_ASYNC=false): fetch
    // the final state now rather than after the first poll delay.
    const finished = accepted.status === "succeeded" || accepted.status === "failed";
    if (finished) poll();
    else timer = setTimeout(poll, pollDelay(attempt++));
  });
}

// Waits for `started`'s job if it has one, then returns `refetch()`; or returns its data.
export async function settle<T>(
  started: Started<T>,
  refetch: () => Promise<T>,
  options: { onUpdate?: (job: Job) => void; signal?: AbortSignal } = {},
): Promise<T> {
  if (!started.job) return started.data;
  await waitForJob(started.job, options);
  return refetch();
}
