/**
 * Continue Batch Job API
 *
 * POST /api/batch/[jobId]/continue - Continue processing a waiting job
 */

import { NextRequest, NextResponse } from "next/server";
import { AuthError, requireAdmin } from "@/lib/auth";
import { apiError } from "@/lib/api-error";
import { prisma } from "@/lib/db";
import { PrismaBatchJobRepository } from "@/batch/infrastructure";
import { BatchJobOrchestrator } from "@/batch/application";
import { ContinueBatchJobUseCase } from "@/batch/application/use-cases";
import { initializeProcessors } from "@/batch/application/processors";

const repository = new PrismaBatchJobRepository(prisma);

// Initialize processors
initializeProcessors(prisma);

const orchestrator = new BatchJobOrchestrator(repository);

interface RouteParams {
  params: Promise<{ jobId: string }>;
}

/**
 * POST /api/batch/[jobId]/continue
 * Continue processing a batch job (next chunk)
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    await requireAdmin(request);
    const { jobId } = await params;

    const useCase = new ContinueBatchJobUseCase(orchestrator);
    const result = await useCase.execute({ jobId });

    if (!result.success) {
      const status = result.error?.includes("not found")
        ? 404
        : result.error?.includes("Cannot continue")
          ? 400
          : 500;
      return NextResponse.json({ success: false, error: result.error }, { status });
    }

    return NextResponse.json(
      {
        success: true,
        job: result.job?.toJSON(),
        progress: result.chunkResult?.progress,
        shouldContinue: result.chunkResult?.shouldContinue,
        isComplete: result.isComplete,
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return apiError(error.message, error.statusCode);
    }
    console.error("Error continuing batch job:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
