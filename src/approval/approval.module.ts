import { Global, Module } from "@nestjs/common";
import { ApprovalInvalidator } from "./approval-invalidator.js";

/** E-01~E-03을 구현할 때 Controller와 Service를 여기에 더한다. */
@Global()
@Module({
  providers: [ApprovalInvalidator],
  exports: [ApprovalInvalidator],
})
export class ApprovalModule {}
