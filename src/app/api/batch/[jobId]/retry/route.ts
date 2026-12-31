/**
 * Retry Batch Job API
 *
 * POST /api/batch/[jobId]/retry - Retry a failed job
 */

import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/api-error";
import { prisma } from "@/lib/db";
import { PrismaBatchJobRepository } from "@/batch/infrastructure";
import { BatchJobOrchestrator } from "@/batch/application";
import { RetryBatchJobUseCase } from "@/batch/application/use-cases";
import { initializeProcessors } from "@/batch/application/processors";

const repository = new PrismaBatchJobRepository(prisma);

// Initialize processors
initializeProcessors(prisma);

const orchestrator = new BatchJobOrchestrator(repository);

interface RouteParams {
  params: Promise<{ jobId: string }>;
}

/**
 * POST /api/batch/[jobId]/retry
 * Retry a failed batch job
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    await requireAdmin(request);
    const { jobId } = await params;

    const useCase = new RetryBatchJobUseCase(orchestrator);
    const result = await useCase.execute({ jobId });

    if (!result.success) {
      const status = result.error?.includes("not found")
        ? 404
        : result.error?.includes("Can only retry")
          ? 400
          : 500;
      return NextResponse.json({ success: false, error: result.error }, { status });
    }

    return NextResponse.json(
      {
        success: true,
        newJob: result.newJob?.toJSON(),
        progress: result.chunkResult?.progress,
        shouldContinue: result.chunkResult?.shouldContinue,
        message: "Job retry started",
      },
      { status: 202 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return apiError(error.message, error.statusCode);
    }
    console.error("Error retrying batch job:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
