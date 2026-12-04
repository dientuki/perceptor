import { Field, InputType, Int } from '@nestjs/graphql';
import { IsInt, IsOptional, IsString } from 'class-validator';

// Spec 132, T025 REQ-5 REQ-6
@InputType({
  description:
    '0.2.0, REQ-5/REQ-6: the user\'s album for one folder. `albumId` null means "Sin asignar".',
})
export class MusicTorrentFolderAlbumInput {
  @Field({
    description:
      'A folder as it prefixes `MusicTorrentFile.path`, without a trailing slash.',
  })
  @IsString()
  folder: string;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  albumId?: number | null;
}
