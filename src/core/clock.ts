import { Injectable } from "@nestjs/common";

/** 시스템 시각은 이 클래스로만 읽는다. 시험에서는 now()를 고정한 가짜로 바꾼다. */
@Injectable()
export class Clock {
  /** 초 단위 UTC */
  now(): number {
    return Math.floor(Date.now() / 1000);
  }
}
