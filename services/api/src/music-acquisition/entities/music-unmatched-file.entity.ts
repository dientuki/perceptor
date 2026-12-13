import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 165, REQ-2 REQ-3
@ObjectType()
export class MusicUnmatchedFile {
  @Field({
    description:
      "Relative to the source's folder, as in Download.unmatchedFiles.",
  })
  path: string;

  @Field(() => Int, {
    nullable: true,
    description: 'Null for a source scanned before 165.',
  })
  durationMs: number | null;
}
