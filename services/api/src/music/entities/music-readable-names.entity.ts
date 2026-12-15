import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 169, REQ-3
@ObjectType()
export class MusicReadableTrackProposal {
  @Field(() => Int)
  trackId: number;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field()
  catalogTitle: string;

  @Field()
  proposedTitle: string;
}

// Spec 169, REQ-3
@ObjectType()
export class MusicReadableArtistProposal {
  @Field(() => Int)
  artistId: number;

  @Field()
  catalogName: string;

  @Field()
  proposedName: string;
}

// Spec 169, REQ-3
@ObjectType()
export class MusicReadableNames {
  @Field(() => [MusicReadableTrackProposal])
  tracks: MusicReadableTrackProposal[];

  @Field(() => [MusicReadableArtistProposal])
  artists: MusicReadableArtistProposal[];
}
