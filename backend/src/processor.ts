import * as Sentry from '@sentry/node';

// Processing configuration
const TRANSCODE_PRESETS = ['web-optimized', 'mobile', 'high-quality', 'thumbnail-only'] as const;
type TranscodePreset = typeof TRANSCODE_PRESETS[number];

// Simulated processing delays
const PROCESSING_DELAYS = {
  optimize: { min: 500, max: 1500 },
  thumbnail: { min: 300, max: 800 }
} as const;

// Helper function to simulate processing delay
const simulateDelay = (min: number, max: number): Promise<void> => {
  const duration = Math.floor(Math.random() * (max - min) + min);
  return new Promise(resolve => setTimeout(resolve, duration));
};

// Helper function to randomly select from array
const randomChoice = <T>(arr: readonly T[]): T => 
  arr[Math.floor(Math.random() * arr.length)];

export interface ProcessingJob {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  createdAt: Date;
  completedAt?: Date;
  sentryTrace?: string;
  sentryBaggage?: string;
  enqueuedAt?: number;
  result?: {
    optimized: boolean;
    thumbnailCreated: boolean;
    sizeSaved?: number;
    error?: string;
  };
}

// Simple in-memory job store
const jobs = new Map<string, ProcessingJob>();

export function getJob(id: string): ProcessingJob | undefined {
  return jobs.get(id);
}

export function createJob(fileName: string, fileType: string, fileSize: number): ProcessingJob {
  const job: ProcessingJob = {
    id: Date.now().toString() + '-' + Math.random().toString(36).substr(2, 9),
    fileName,
    fileType,
    fileSize,
    status: 'pending',
    createdAt: new Date()
  };
  
  jobs.set(job.id, job);
  return job;
}

export async function processMedia(job: ProcessingJob): Promise<void> {
  console.log(`📸 SnapTrace: Starting processing for ${job.fileName}`);
  
  // Update job status
  job.status = 'processing';
  jobs.set(job.id, job);

  // Continue trace from producer using stored trace headers
  await Sentry.continueTrace(
    { sentryTrace: job.sentryTrace, baggage: job.sentryBaggage },
    async () => {
      // Parent span for the consumer transaction
      await Sentry.startSpan(
        {
          name: 'media_processing_consumer',
        },
        async (parentSpan) => {
          // Consumer span: Process the queued job
          await Sentry.startSpan(
            {
              op: 'queue.process',
              name: 'queue_consumer',
              attributes: {
                'messaging.message.id': job.id,
                'messaging.destination.name': 'media-processing',
                'messaging.message.body.size': job.fileSize,
                'messaging.message.receive.latency': Date.now() - (job.enqueuedAt || Date.now()),
                'messaging.message.retry.count': 0,
              }
            },
            async (span) => {
              try {
                const startTime = Date.now();
                const operations: string[] = [];
                
                // Add job-specific attributes
                span?.setAttribute('media.size_bytes', job.fileSize);
                span?.setAttribute('media.mime_type', job.fileType);
                span?.setAttribute('media.size_bucket', getSizeBucket(job.fileSize));
                
                // Simulate image optimization and thumbnail generation
                if (job.fileType.startsWith('image/')) {
                  // Note: No separate spans for these operations - use attributes instead
                  await optimizeImage(); // Simulated delay
                  operations.push('optimize');
                  
                  await generateThumbnail(); // Simulated delay
                  operations.push('thumbnail');
                }
                
                // Calculate results
                const sizeSaved = Math.floor(job.fileSize * 0.3); // 30% reduction
                const thumbnailCreated = Math.random() > 0.05; // 95% success rate
                
                // Rich attributes instead of multiple spans
                span?.setAttribute('processing.operations', JSON.stringify(operations));
                span?.setAttribute('processing.optimization_level', 'high');
                span?.setAttribute('processing.thumbnail_created', thumbnailCreated);
                span?.setAttribute('processing.duration_ms', Date.now() - startTime);
                span?.setAttribute('result.size_saved_bytes', sizeSaved);
                span?.setAttribute('result.size_reduction_percent', 30);
                span?.setAttribute('result.status', 'success');
                
                // Update job status
                job.status = 'completed';
                
                // Mark parent span as successful
                parentSpan.setStatus({ code: 1, message: 'ok' });
                
                // Update job with results
                job.completedAt = new Date();
                job.result = {
                  optimized: true,
                  thumbnailCreated,
                  sizeSaved
                };
                
                console.log(`✅ SnapTrace: Processing completed for ${job.fileName} (saved ${(sizeSaved / 1024).toFixed(1)}KB)`);
                
              } catch (error) {
                span?.setAttribute('result.status', 'failed');
                span?.setAttribute('error.message', error instanceof Error ? error.message : 'Unknown error');
                parentSpan.setStatus({ code: 2, message: 'error' });
                
                // Update job with error
                job.status = 'failed';
                job.completedAt = new Date();
                job.result = {
                  optimized: false,
                  thumbnailCreated: false,
                  error: error instanceof Error ? error.message : 'Unknown error'
                };
                
                Sentry.captureException(error);
              } finally {
                jobs.set(job.id, job);
              }
            }
          );
        }
      );
    }
  );
}

// Simulated image optimization function
async function optimizeImage(): Promise<void> {
  await simulateDelay(PROCESSING_DELAYS.optimize.min, PROCESSING_DELAYS.optimize.max);
}

// Simulated thumbnail generation function
async function generateThumbnail(): Promise<void> {
  await simulateDelay(PROCESSING_DELAYS.thumbnail.min, PROCESSING_DELAYS.thumbnail.max);
}

function getSizeBucket(fileSize: number): 'small' | 'medium' | 'large' {
  if (fileSize > 10 * 1024 * 1024) return 'large';
  if (fileSize > 1024 * 1024) return 'medium';
  return 'small';
}