export type RenderProbeStage = "ffprobe_duration" | "ffmpeg_demux";

/**
 * Thrown when ffprobe/ffmpeg cannot determine a usable source duration.
 * Carries stderr for API diagnostics (not shown verbatim to users in the main message).
 */
export class RenderProbeError extends Error {
  readonly stderrTail: string;
  readonly parsedDuration: number | null;
  readonly probeStage: RenderProbeStage;

  constructor(
    message: string,
    opts: { stderrTail: string; parsedDuration: number | null; probeStage: RenderProbeStage },
  ) {
    super(message);
    this.name = "RenderProbeError";
    this.stderrTail = opts.stderrTail;
    this.parsedDuration = opts.parsedDuration;
    this.probeStage = opts.probeStage;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isRenderProbeError(e: unknown): e is RenderProbeError {
  return e instanceof RenderProbeError;
}
