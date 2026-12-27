import base64
import json
import sys

import mutagen.apev2
import mutagen.id3
from mutagen.flac import FLAC, Picture
from mutagen.id3 import (
    APIC,
    ID3,
    ID3NoHeaderError,
    TALB,
    TCMP,
    TCON,
    TYER,
    TIT2,
    TPE1,
    TPE2,
    TPOS,
    TRCK,
    TXXX,
    UFID,
)
from mutagen.mp4 import MP4, MP4Cover, MP4FreeForm
from mutagen.oggopus import OggOpus
from mutagen.oggvorbis import OggVorbis

MUSICBRAINZ_UFID_OWNER = "http://musicbrainz.org"
ITUNES_FREEFORM = "----:com.apple.iTunes:"
FRONT_COVER = 3
PROVENANCE_PREFIX = "PERCEPTOR_"
VORBIS_PICTURE = "METADATA_BLOCK_PICTURE"
LOUDNESS_NAMES = {
    "TRACK": ("R128_TRACK_GAIN", "REPLAYGAIN_TRACK_GAIN", "REPLAYGAIN_TRACK_PEAK"),
    "ALBUM": ("R128_ALBUM_GAIN", "REPLAYGAIN_ALBUM_GAIN", "REPLAYGAIN_ALBUM_PEAK"),
}
ALBUM_LOUDNESS = frozenset(LOUDNESS_NAMES["ALBUM"])
ALL_LOUDNESS = ALBUM_LOUDNESS | frozenset(LOUDNESS_NAMES["TRACK"])


# Spec 178, REQ-2 REQ-3
def loudness_entries(loudness, scope, opus=False):
    if not loudness:
        return []
    r128, gain, peak = LOUDNESS_NAMES[scope]
    if opus:
        return [(r128, "%d" % round((-23 - loudness["lufs"]) * 256))]
    return [(gain, "%.2f dB" % (-18 - loudness["lufs"])), (peak, "%.6f" % loudness["peak"])]


def freeform_name(key):
    return key[len(ITUNES_FREEFORM):].upper() if key.startswith(ITUNES_FREEFORM) else None


def provenance_entries(provenance):
    provenance = provenance or {}
    pairs = [
        ("PERCEPTOR_SOURCE", provenance.get("source")),
        ("PERCEPTOR_PROVIDER", provenance.get("provider")),
        ("PERCEPTOR_VERSION", provenance.get("version")),
        ("PERCEPTOR_ENCODED_AT", provenance.get("encodedAt")),
        ("PERCEPTOR_SOURCE_QUALITY", provenance.get("sourceQuality")),
    ]
    return [(name, str(value)) for name, value in pairs if present(value)]


def is_provenance(name):
    return name.upper().startswith(PROVENANCE_PREFIX)


def kept_comments(comments, keep_provenance, keep_picture, keep_loudness):
    return [
        (key, value)
        for key, value in comments or []
        if (keep_provenance and is_provenance(key))
        or (keep_picture and key.upper() == VORBIS_PICTURE)
        or (keep_loudness and key.upper() in ALL_LOUDNESS)
    ]


def present(value):
    if value is None:
        return False
    if isinstance(value, str):
        return value.strip() != ""
    if isinstance(value, list):
        return len(value) > 0
    return True


def text(value):
    return str(value)


def strings(values):
    return [str(v) for v in values if present(v)]


# Spec 154, REQ-16
def separated_artists(tags):
    names = strings(tags.get("artists") or [])
    return names if len(names) >= 2 else None


def read_cover(cover_path):
    if not present(cover_path):
        return None
    with open(cover_path, "rb") as handle:
        return handle.read()


def flac_picture(data):
    picture = Picture()
    picture.type = FRONT_COVER
    picture.mime = "image/jpeg"
    picture.desc = ""
    picture.data = data
    return picture


def vorbis_entries(tags, provenance=None):
    entries = []

    def put(key, value):
        if present(value):
            entries.append((key, text(value)))

    put("TITLE", tags.get("title"))
    # Spec 154, REQ-16
    separated = separated_artists(tags)
    if separated:
        for name in separated:
            entries.append(("ARTIST", name))
    else:
        put("ARTIST", tags.get("artist"))
    # Spec 154, REQ-15
    for name in strings(tags.get("artists") or []):
        entries.append(("ARTISTS", name))
    put("ALBUMARTIST", tags.get("albumArtist"))
    put("ALBUM", tags.get("album"))
    put("TRACKNUMBER", tags.get("trackNumber"))
    put("TRACKTOTAL", tags.get("trackTotal"))
    put("DISCNUMBER", tags.get("discNumber"))
    put("DISCTOTAL", tags.get("discTotal"))
    put("DATE", tags.get("year"))
    for genre in strings(tags.get("genres") or []):
        entries.append(("GENRE", genre))
    if tags.get("compilation") is True:
        entries.append(("COMPILATION", "1"))
    put("MUSICBRAINZ_TRACKID", tags.get("recordingMbid"))
    put("MUSICBRAINZ_ALBUMID", tags.get("releaseMbid"))
    put("MUSICBRAINZ_RELEASEGROUPID", tags.get("releaseGroupMbid"))
    for mbid in strings(tags.get("artistMbids") or []):
        entries.append(("MUSICBRAINZ_ARTISTID", mbid))
    put("MUSICBRAINZ_ALBUMARTISTID", tags.get("albumArtistMbid"))
    entries.extend(provenance_entries(provenance))
    return entries


def numbered(number, total):
    if not present(number):
        return None
    if present(total):
        return "%s/%s" % (number, total)
    return text(number)


def write_ogg(path, tags, cover, provenance, keep_provenance, keep_cover, loudness, keep_loudness):
    opus = path_is_opus(path)
    audio = OggOpus(path) if opus else OggVorbis(path)
    if audio.tags is None:
        audio.add_tags()
    kept = kept_comments(audio.tags, keep_provenance, keep_cover and cover is None, keep_loudness)
    audio.tags.clear()
    entries = vorbis_entries(tags, None if keep_provenance else provenance)
    for key, value in entries + loudness_entries(loudness, "TRACK", opus) + kept:
        audio.tags.append((key, value))
    if cover is not None:
        encoded = base64.b64encode(flac_picture(cover).write()).decode("ascii")
        audio.tags.append((VORBIS_PICTURE, encoded))
    audio.save()


def path_is_opus(path):
    with open(path, "rb") as handle:
        head = handle.read(64 * 1024)
    return b"OpusHead" in head


def write_flac(path, tags, cover, provenance, keep_provenance, keep_cover, loudness, keep_loudness):
    audio = FLAC(path)
    keep_picture = keep_cover and cover is None
    if not keep_picture:
        audio.clear_pictures()
    if audio.tags is None:
        audio.add_tags()
    kept = kept_comments(audio.tags, keep_provenance, keep_picture, keep_loudness)
    audio.tags.clear()
    entries = vorbis_entries(tags, None if keep_provenance else provenance)
    for key, value in entries + loudness_entries(loudness, "TRACK") + kept:
        audio.tags.append((key, value))
    if cover is not None:
        audio.add_picture(flac_picture(cover))
    audio.save(deleteid3=True)


def kept_frames(path, keep_provenance, keep_picture, keep_loudness):
    if not (keep_provenance or keep_picture or keep_loudness):
        return []
    try:
        existing = ID3(path)
    except ID3NoHeaderError:
        return []
    kept = []
    if keep_provenance:
        kept.extend(frame for frame in existing.getall("TXXX") if is_provenance(frame.desc))
    if keep_picture:
        kept.extend(existing.getall("APIC"))
    if keep_loudness:
        kept.extend(frame for frame in existing.getall("TXXX") if frame.desc.upper() in ALL_LOUDNESS)
    return kept


def write_mp3(path, tags, cover, provenance, keep_provenance, keep_cover, loudness, keep_loudness):
    kept = kept_frames(path, keep_provenance, keep_cover and cover is None, keep_loudness)
    mutagen.id3.delete(path, delete_v1=True, delete_v2=True)
    # Spec 178, REQ-4
    if not keep_loudness:
        mutagen.apev2.delete(path)
    id3 = ID3()

    def put(frame, value):
        if present(value):
            id3.add(frame(encoding=3, text=[text(value)]))

    put(TIT2, tags.get("title"))
    # Spec 154, REQ-16
    separated = separated_artists(tags)
    if separated:
        album_artist = tags.get("albumArtist")
        compilation = tags.get("compilation") is True
        put(TPE1, separated[0] if compilation or not present(album_artist) else album_artist)
    else:
        put(TPE1, tags.get("artist"))
    put(TPE2, tags.get("albumArtist"))
    put(TALB, tags.get("album"))
    put(TRCK, numbered(tags.get("trackNumber"), tags.get("trackTotal")))
    put(TPOS, numbered(tags.get("discNumber"), tags.get("discTotal")))
    put(TYER, tags.get("year"))
    genres = strings(tags.get("genres") or [])
    if genres:
        id3.add(TCON(encoding=3, text=[genres[0]]))
    if tags.get("compilation") is True:
        id3.add(TCMP(encoding=3, text=["1"]))
    if present(tags.get("recordingMbid")):
        id3.add(UFID(owner=MUSICBRAINZ_UFID_OWNER, data=text(tags["recordingMbid"]).encode("ascii")))

    def txxx(desc, value):
        if present(value):
            id3.add(TXXX(encoding=3, desc=desc, text=[text(value)]))

    # Spec 154, REQ-15
    txxx("ARTISTS", "/".join(strings(tags.get("artists") or [])))
    txxx("MusicBrainz Album Id", tags.get("releaseMbid"))
    txxx("MusicBrainz Release Group Id", tags.get("releaseGroupMbid"))
    artist_mbids = strings(tags.get("artistMbids") or [])
    if artist_mbids:
        txxx("MusicBrainz Artist Id", "/".join(artist_mbids))
    txxx("MusicBrainz Album Artist Id", tags.get("albumArtistMbid"))
    for name, value in provenance_entries(None if keep_provenance else provenance):
        txxx(name, value)
    for name, value in loudness_entries(loudness, "TRACK"):
        txxx(name, value)
    for frame in kept:
        id3.add(frame)
    if cover is not None:
        id3.add(APIC(encoding=3, mime="image/jpeg", type=FRONT_COVER, desc="", data=cover))
    id3.save(path, v1=0, v2_version=3)


def write_mp4(path, tags, cover, provenance, keep_provenance, keep_cover, loudness, keep_loudness):
    audio = MP4(path)
    kept = {}
    for key, value in (audio.tags or {}).items():
        if keep_provenance and key.startswith(ITUNES_FREEFORM) and is_provenance(key[len(ITUNES_FREEFORM):]):
            kept[key] = value
        elif keep_cover and cover is None and key == "covr":
            kept[key] = value
        elif keep_loudness and freeform_name(key) in ALL_LOUDNESS:
            kept[key] = value
    if audio.tags is not None:
        audio.delete()
        audio = MP4(path)
    if audio.tags is None:
        audio.add_tags()
    atoms = audio.tags

    def put(key, value):
        if present(value):
            atoms[key] = [text(value)]

    def freeform(name, values):
        values = strings(values)
        if values:
            atoms[ITUNES_FREEFORM + name] = [MP4FreeForm(v.encode("utf-8")) for v in values]

    put("\xa9nam", tags.get("title"))
    # Spec 154, REQ-16
    separated = separated_artists(tags)
    if separated:
        atoms["\xa9ART"] = separated
    else:
        put("\xa9ART", tags.get("artist"))
    put("aART", tags.get("albumArtist"))
    put("\xa9alb", tags.get("album"))
    if present(tags.get("trackNumber")):
        atoms["trkn"] = [(int(tags["trackNumber"]), int(tags.get("trackTotal") or 0))]
    if present(tags.get("discNumber")):
        atoms["disk"] = [(int(tags["discNumber"]), int(tags.get("discTotal") or 0))]
    put("\xa9day", tags.get("year"))
    genres = strings(tags.get("genres") or [])
    if genres:
        atoms["\xa9gen"] = genres
    if tags.get("compilation") is True:
        atoms["cpil"] = True
    # Spec 154, REQ-15
    freeform("ARTISTS", tags.get("artists") or [])
    freeform("MusicBrainz Track Id", [tags.get("recordingMbid")])
    freeform("MusicBrainz Album Id", [tags.get("releaseMbid")])
    freeform("MusicBrainz Release Group Id", [tags.get("releaseGroupMbid")])
    freeform("MusicBrainz Artist Id", tags.get("artistMbids") or [])
    freeform("MusicBrainz Album Artist Id", [tags.get("albumArtistMbid")])
    for name, value in provenance_entries(None if keep_provenance else provenance):
        freeform(name, [value])
    for name, value in loudness_entries(loudness, "TRACK"):
        freeform(name.lower(), [value])
    for key, value in kept.items():
        atoms[key] = value
    if cover is not None:
        atoms["covr"] = [MP4Cover(cover, imageformat=MP4Cover.FORMAT_JPEG)]
    audio.save()


def is_front_comment(key, value):
    if key.upper() != VORBIS_PICTURE:
        return False
    try:
        return Picture(base64.b64decode(value)).type == FRONT_COVER
    except Exception:
        return False


def replace_ogg_cover(path, cover):
    audio = OggOpus(path) if path_is_opus(path) else OggVorbis(path)
    if audio.tags is None:
        audio.add_tags()
    kept = [(key, value) for key, value in audio.tags if not is_front_comment(key, value)]
    audio.tags.clear()
    for entry in kept:
        audio.tags.append(entry)
    audio.tags.append((VORBIS_PICTURE, base64.b64encode(flac_picture(cover).write()).decode("ascii")))
    audio.save()


def replace_flac_cover(path, cover):
    audio = FLAC(path)
    others = [picture for picture in audio.pictures if picture.type != FRONT_COVER]
    audio.clear_pictures()
    audio.add_picture(flac_picture(cover))
    for picture in others:
        audio.add_picture(picture)
    audio.save()


def replace_mp3_cover(path, cover):
    # translate=False and the file's own version: no frame is converted on the way through.
    try:
        id3 = ID3(path, translate=False)
        version = id3.version[1]
    except ID3NoHeaderError:
        id3 = ID3()
        version = 3
    if version < 3:
        id3.update_to_v23()
        version = 3
    for key in [key for key, frame in id3.items() if frame.FrameID == "APIC" and frame.type == FRONT_COVER]:
        del id3[key]
    # mutagen keys APIC by description: reusing one would replace that other picture.
    desc = ""
    while "APIC:" + desc in id3:
        desc += " "
    id3.add(APIC(encoding=3, mime="image/jpeg", type=FRONT_COVER, desc=desc, data=cover))
    id3.save(path, v1=1, v2_version=version, v23_sep=None)


def replace_mp4_cover(path, cover):
    audio = MP4(path)
    if audio.tags is None:
        audio.add_tags()
    others = list(audio.tags.get("covr", []))[1:]
    audio.tags["covr"] = [MP4Cover(cover, imageformat=MP4Cover.FORMAT_JPEG)] + others
    audio.save()


# Spec 178, REQ-6 NFR-3 NFR-5
def write_album_comments(audio, loudness, opus):
    if audio.tags is None:
        audio.add_tags()
    kept = [(key, value) for key, value in audio.tags if key.upper() not in ALBUM_LOUDNESS]
    audio.tags.clear()
    for entry in kept + loudness_entries(loudness, "ALBUM", opus):
        audio.tags.append(entry)
    audio.save()


def album_gain_ogg(path, loudness):
    opus = path_is_opus(path)
    write_album_comments(OggOpus(path) if opus else OggVorbis(path), loudness, opus)


def album_gain_flac(path, loudness):
    write_album_comments(FLAC(path), loudness, False)


def album_gain_mp3(path, loudness):
    try:
        id3 = ID3(path, translate=False)
        version = id3.version[1]
    except ID3NoHeaderError:
        id3 = ID3()
        version = 3
    if version < 3:
        id3.update_to_v23()
        version = 3
    for key in [k for k, f in id3.items() if f.FrameID == "TXXX" and f.desc.upper() in ALBUM_LOUDNESS]:
        del id3[key]
    for name, value in loudness_entries(loudness, "ALBUM"):
        id3.add(TXXX(encoding=3, desc=name, text=[value]))
    id3.save(path, v1=1, v2_version=version, v23_sep=None)


def album_gain_mp4(path, loudness):
    audio = MP4(path)
    if audio.tags is None:
        audio.add_tags()
    for key in [key for key in audio.tags.keys() if freeform_name(key) in ALBUM_LOUDNESS]:
        del audio.tags[key]
    for name, value in loudness_entries(loudness, "ALBUM"):
        audio.tags[ITUNES_FREEFORM + name.lower()] = [MP4FreeForm(value.encode("utf-8"))]
    audio.save()


ALBUM_GAIN_WRITERS = {
    "mp3": album_gain_mp3,
    "ogg": album_gain_ogg,
    "flac": album_gain_flac,
    "mp4": album_gain_mp4,
}


# Spec 153, REQ-6
COVER_WRITERS = {
    "mp3": replace_mp3_cover,
    "ogg": replace_ogg_cover,
    "flac": replace_flac_cover,
    "mp4": replace_mp4_cover,
}


WRITERS = {
    "mp3": write_mp3,
    "ogg": write_ogg,
    "flac": write_flac,
    "mp4": write_mp4,
}


def main():
    request = json.loads(sys.stdin.read())
    container = request["container"]
    if container not in WRITERS:
        raise ValueError("unknown container: %r" % (container,))
    if request.get("albumGainOnly") is True:
        if not request.get("loudness"):
            raise ValueError("albumGainOnly needs a loudness")
        ALBUM_GAIN_WRITERS[container](request["path"], request["loudness"])
        return
    cover = read_cover(request.get("coverPath"))
    if request.get("coverOnly") is True:
        if not cover:
            raise ValueError("coverOnly needs a cover")
        COVER_WRITERS[container](request["path"], cover)
        return
    WRITERS[container](
        request["path"],
        request["tags"],
        cover,
        request.get("provenance"),
        request.get("keepProvenance") is True,
        request.get("keepCoverWhenNone") is True,
        request.get("loudness"),
        request.get("keepLoudness") is True,
    )


if __name__ == "__main__":
    main()
