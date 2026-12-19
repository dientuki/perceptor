import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicTrack } from './music-track.entity';
import { MusicCatalogSource } from './music-catalog.enum';

// Spec 125, REQ-8 REQ-9 REQ-10 REQ-14
@ObjectType()
export class MusicAlbum {
  @Field(() => Int)
  id: number;

  @Field(() => String, { nullable: true })
  mbid: string | null;

  // Spec 140, REQ-15
  @Field(() => MusicCatalogSource)
  source: MusicCatalogSource;

  @Field()
  sourceId: string;

  @Field(() => String, { nullable: true })
  sourceUrl: string | null;

  @Field(() => [MusicCatalogSource], {
    description: 'Catalogs that filled fields its own source left empty.',
  })
  enrichedFrom: MusicCatalogSource[];

  @Field()
  title: string;

  // Spec 144, REQ-16
  @Field({ description: "The catalog's title, whatever the hand title says." })
  catalogTitle: string;

  @Field(() => Boolean, {
    description: 'True while the album has a hand title (REQ-16).',
  })
  titleEdited: boolean;

  // Spec 169, REQ-2
  @Field(() => Boolean, {
    description:
      "REQ-2: a track title or a credited artist's name of this album is Japanese.",
  })
  hasJapaneseNames?: boolean;

  artistId: number;

  @Field(() => String, { nullable: true })
  primaryType: string | null;

  @Field(() => [String])
  secondaryTypes: string[];

  @Field(() => String, {
    nullable: true,
    description:
      'ISO date, as precise as MusicBrainz has it (YYYY, YYYY-MM or YYYY-MM-DD).',
  })
  firstReleaseDate: string | null;

  @Field(() => Int, { nullable: true })
  year: number | null;

  @Field(() => String, {
    nullable: true,
    description:
      "The album's cover. Since 174, when the album has an uploaded cover (REQ-9), this is a same-origin relative path served by web (`/music/albums/<id>/cover?v=<uploadedAt epoch ms>`), not a catalog URL.",
  })
  coverUrl: string | null;

  // Spec 174, REQ-12
  @Field(() => Boolean, {
    description: 'True while the album has an uploaded cover (REQ-12).',
  })
  coverUploaded: boolean;

  @Field(() => [String])
  genres: string[];

  @Field(() => Boolean, {
    description: 'True while the album has a hand genre list (REQ-1).',
  })
  genresEdited: boolean;

  @Field(() => String, { nullable: true })
  editionMbid: string | null;

  // Spec 148, REQ-11
  @Field(() => String, {
    nullable: true,
    description:
      "Readable name of the MusicBrainz edition in `editionMbid`, e.g. `Limited Edition - CD - Europe`; null with no edition or when MusicBrainz cannot be read. Resolved by a field resolver, cached 30 days.",
  })
  editionLabel?: string | null;

  // Spec 142, REQ-6
  @Field(() => String, {
    nullable: true,
    description:
      "The selected edition's id in `source`. Equals sourceId for a single-edition album.",
  })
  editionSourceId: string | null;

  @Field(() => String, { nullable: true })
  barcode: string | null;

  @Field()
  inLibrary?: boolean;

  @Field(() => Int, {
    description:
      'How many users other than the caller hold this album. Advisory.',
  })
  otherOwners?: number;

  @Field(() => [MusicTrack], {
    description: "Empty until the album's own fetch has finished.",
  })
  tracks?: MusicTrack[];

  // Spec 126, REQ-1
  @Field(() => String)
  status: string;

  // Spec 154, REQ-1
  @Field(() => Boolean, {
    description: 'True when the album files as a compilation (REQ-1).',
  })
  compilation: boolean;

  // Spec 154, Amendments 0.2.0
  @Field(() => String, {
    nullable: true,
    description:
      'The album artist a compilation shows and files under (the music_compilations_album_artist Setting). Null when the album is not a compilation.',
  })
  compilationArtistName?: string | null;

  // Spec 154, Amendments 0.2.0
  @Field(() => Int, {
    nullable: true,
    description:
      'The Various Artists artist row the compilation artist links to, when the caller can open it. Null when the album is not a compilation.',
  })
  compilationArtistId?: number | null;

  // Spec 171, REQ-14
  @Field(() => Boolean, {
    description:
      "True when the album artist is the catalog's Various Artists (REQ-14): the album cannot be unmarked as a compilation.",
  })
  compilationLocked?: boolean;

  @Field(() => Int)
  downloadedTrackCount?: number;

  // Spec 155, REQ-3
  @Field(() => Boolean, {
    description:
      'The caller\'s "Descargar automáticamente" check (spec 155, REQ-3). False when the caller does not own the album.',
  })
  autoAcquire?: boolean;

  // Spec 155, REQ-1
  @Field(() => Boolean, {
    description:
      'True while the album is a new release for the caller (spec 155, REQ-1).',
  })
  isNewRelease?: boolean;
}
