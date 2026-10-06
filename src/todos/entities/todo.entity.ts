import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class Todo {
  @ApiProperty({ description: 'Todo 식별자', example: 1 })
  id: number;

  @ApiProperty({ description: '할 일 제목', example: 'NestJS 공부하기' })
  title: string;

  @ApiProperty({ description: '소유 사용자 ID', format: 'uuid' })
  userId: string;

  @ApiPropertyOptional({
    description: '할 일에 대한 상세 설명',
    example: 'Todo CRUD API와 Swagger 문서 만들기',
  })
  description?: string | null;

  @ApiProperty({ description: '할 일 완료 여부', example: false })
  completed: boolean;

  @ApiProperty({
    description: '생성 시각',
    example: '2026-09-29T01:00:00.000Z',
  })
  createdAt: Date;

  @ApiProperty({
    description: '마지막 수정 시각',
    example: '2026-09-29T01:00:00.000Z',
  })
  updatedAt: Date;
}
