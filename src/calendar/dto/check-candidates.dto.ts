import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsString } from "class-validator";

export class CheckCandidatesDto {
  @IsArray()
  @ArrayMinSize(1, { message: "candidateIds는 1~50개여야 합니다." })
  @ArrayMaxSize(50, { message: "candidateIds는 1~50개여야 합니다." })
  @ArrayUnique()
  @IsString({ each: true })
  candidateIds!: string[];
}
