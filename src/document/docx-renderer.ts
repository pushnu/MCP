import { Injectable } from "@nestjs/common";

@Injectable()
export class DocxRenderer {
  render(_template: Buffer, _values: Record<string, string>): Buffer {
    throw new Error("not implemented");
  }
}
