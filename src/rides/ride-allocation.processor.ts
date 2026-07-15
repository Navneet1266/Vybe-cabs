import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { RideAllocationService } from "./ride-allocation.service";
import { ROUND_TIMEOUT_JOB, RIDE_ROUNDS_QUEUE } from "./rides.constants";

interface RoundTimeoutJobData {
  rideId: string;
  round: number;
}

@Processor(RIDE_ROUNDS_QUEUE)
export class RideAllocationProcessor extends WorkerHost {
  private readonly logger = new Logger(RideAllocationProcessor.name);

  constructor(private readonly allocationService: RideAllocationService) {
    super();
  }

  async process(job: Job<RoundTimeoutJobData>): Promise<void> {
    if (job.name !== ROUND_TIMEOUT_JOB) return;
    const { rideId, round } = job.data;
    this.logger.debug(`Processing round-timeout for ride ${rideId} round ${round}`);
    await this.allocationService.handleRoundTimeout(rideId, round);
  }
}
