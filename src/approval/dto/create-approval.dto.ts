import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsTimeZone,
  Length,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";

export class FieldMappingDto {
  @IsString()
  @Length(1, 100)
  fieldKey!: string;

  @IsString()
  @Length(1, 64)
  profileFieldId!: string;
}

export class CandidateRefDto {
  @IsString()
  @Length(1, 64)
  candidateId!: string;

  @IsInt()
  @Min(1)
  revision!: number;

  @IsBoolean()
  allowConflict!: boolean;
}

export class EventChangesDto {
  @IsOptional()
  @IsString()
  @Length(1, 200)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(10, 40)
  start?: string;

  @IsOptional()
  @IsString()
  @Length(10, 40)
  end?: string | null;

  @IsOptional()
  @IsBoolean()
  allDay?: boolean;

  @IsOptional()
  @IsTimeZone()
  timeZone?: string;

  @IsOptional()
  @IsString()
  @Length(0, 200)
  location?: string | null;

  @IsOptional()
  @IsString()
  @Length(0, 4000)
  description?: string | null;
}

export class DocumentDraftTarget {
  @IsString()
  @Length(1, 64)
  templateId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FieldMappingDto)
  fieldMappings!: FieldMappingDto[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  documentIds?: string[];
}

export class CalendarCreateTarget {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CandidateRefDto)
  candidates!: CandidateRefDto[];
}

export class CalendarUpdateTarget {
  @IsString()
  @Length(1, 64)
  eventId!: string;

  @IsInt()
  @Min(1)
  eventRevision!: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => EventChangesDto)
  changes?: EventChangesDto;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  fromCandidateId?: string | null;

  @ValidateIf((o: CalendarUpdateTarget) => typeof o.fromCandidateId === "string")
  @IsInt()
  @Min(1)
  candidateRevision?: number | null;

  @IsOptional()
  @IsBoolean()
  allowConflict?: boolean;
}

export class CalendarDeleteTarget {
  @IsString()
  @Length(1, 64)
  eventId!: string;

  @IsInt()
  @Min(1)
  eventRevision!: number;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  fromCandidateId?: string | null;

  @ValidateIf((o: CalendarDeleteTarget) => typeof o.fromCandidateId === "string")
  @IsInt()
  @Min(1)
  candidateRevision?: number | null;
}

export const TARGET_BY_ACTION = {
  DOCUMENT_DRAFT: DocumentDraftTarget,
  CALENDAR_CREATE: CalendarCreateTarget,
  CALENDAR_UPDATE: CalendarUpdateTarget,
  CALENDAR_DELETE: CalendarDeleteTarget,
} as const;

export type ApprovalActionType = keyof typeof TARGET_BY_ACTION;

/** target은 actionType에 맞는 클래스로 서비스에서 한 번 더 검증한다(validateInto). */
export class CreateApprovalDto {
  @IsIn(Object.keys(TARGET_BY_ACTION))
  actionType!: ApprovalActionType;

  @IsString()
  @Length(1, 200)
  purpose!: string;

  @IsOptional()
  @IsString()
  @Length(1, 64)
  analysisId?: string | null;

  @IsObject()
  target!: Record<string, unknown>;
}
