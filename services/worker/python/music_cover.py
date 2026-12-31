import base64
import hashlib
import json
import sys

from PIL import Image, ImageOps

FRONT_COVER = 3
VORBIS_PICTURE = "METADATA_BLOCK_PICTURE"


# Spec 153, REQ-2 REQ-3 REQ-4
def prepare(request):
    with Image.open(request["src"]) as source:
        image = ImageOps.exif_transpose(source).convert("RGB")
    width, height = image.size
    short = min(width, height)
    left = (width - short) // 2
    top = (height - short) // 2
    image = image.crop((left, top, left + short, top + short))
    side = min(int(request["side"]), short)
    if side != short:
        image = image.resize((side, side), Image.Resampling.LANCZOS)
    image.save(request["out"], "JPEG", quality=int(request["quality"]), optimize=True)
    return {"width": side, "height": side}


def first_front(pictures):
    return next((p.data for p in pictures if p.type == FRONT_COVER), None)


def vorbis_pictures(tags):
    from mutagen.flac import Picture

    for key, value in tags or []:
        if key.upper() != VORBIS_PICTURE:
            continue
        try:
            yield Picture(base64.b64decode(value))
        except Exception:
            continue


# Spec 153, REQ-7
def front_cover(path, container):
    if container == "mp3":
        from mutagen.id3 import ID3, ID3NoHeaderError

        try:
            tags = ID3(path)
        except ID3NoHeaderError:
            return None
        return first_front(tags.getall("APIC"))
    if container == "flac":
        from mutagen.flac import FLAC

        return first_front(FLAC(path).pictures)
    if container == "ogg":
        import mutagen

        audio = mutagen.File(path)
        if audio is None:
            raise ValueError("not a readable Ogg file")
        return first_front(vorbis_pictures(audio.tags))
    if container == "mp4":
        from mutagen.mp4 import MP4

        covers = (MP4(path).tags or {}).get("covr")
        return bytes(covers[0]) if covers else None
    raise ValueError("unknown container: %r" % (container,))


def extract(request):
    data = front_cover(request["path"], request["container"])
    if not data:
        return {"found": False}
    with open(request["out"], "wb") as handle:
        handle.write(data)
    try:
        with Image.open(request["out"]) as image:
            image.load()
            width, height = image.size
    except Exception as error:
        print("embedded picture cannot be decoded: %s" % error, file=sys.stderr)
        return {"found": False}
    return {"found": True, "width": width, "height": height}


# Spec 182, REQ-3 REQ-7
def fingerprint(request):
    data = front_cover(request["path"], request["container"])
    if data:
        return {"sha256": hashlib.sha256(data).hexdigest()}
    if request["container"] == "mp3":
        from mutagen.mp3 import MP3

        MP3(request["path"])
    return {"sha256": None}


OPERATIONS = {
    "prepare": prepare,
    "extract": extract,
    "fingerprint": fingerprint,
}


def main():
    request = json.loads(sys.stdin.read())
    operation = request.get("op")
    if operation not in OPERATIONS:
        raise ValueError("unknown operation: %r" % (operation,))
    print(json.dumps(OPERATIONS[operation](request)))


if __name__ == "__main__":
    main()
