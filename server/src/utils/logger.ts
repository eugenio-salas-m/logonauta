type GcpSeverity = 'INFO' | 'WARNING' | 'ERROR';

export interface MemoryUsageSnapshot {
  rssMb: number;
  heapUsedMb: number;
  heapTotalMb: number;
  externalMb: number;
}

function bytesToMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

export function getMemoryUsageSnapshot(): MemoryUsageSnapshot {
  const usage = process.memoryUsage();
  return {
    rssMb: bytesToMb(usage.rss),
    heapUsedMb: bytesToMb(usage.heapUsed),
    heapTotalMb: bytesToMb(usage.heapTotal),
    externalMb: bytesToMb(usage.external),
  };
}

function safeSerialize(entry: Record<string, unknown>): string {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      severity: entry.severity,
      timestamp: entry.timestamp,
      event: entry.event,
      message: entry.message,
      serializationError: true,
      memoryUsage: entry.memoryUsage,
    });
  }
}

function writeLog(
  severity: GcpSeverity,
  event: string,
  message: string,
  meta: Record<string, unknown> = {}
): void {
  const entry: Record<string, unknown> = {
    ...meta,
    severity,
    timestamp: new Date().toISOString(),
    event,
    message,
    memoryUsage: getMemoryUsageSnapshot(),
  };

  process.stdout.write(`${safeSerialize(entry)}\n`);
}

export const logger = {
  info(event: string, message: string, meta?: Record<string, unknown>): void {
    writeLog('INFO', event, message, meta);
  },
  warning(
    event: string,
    message: string,
    meta?: Record<string, unknown>
  ): void {
    writeLog('WARNING', event, message, meta);
  },
  error(event: string, message: string, meta?: Record<string, unknown>): void {
    writeLog('ERROR', event, message, meta);
  },
};
