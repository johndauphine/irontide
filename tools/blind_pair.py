"""Build blind A/B images: one of our captures beside one reference picture.

Logos are cropped away and both pictures get the same size and JPEG quality. The side is
random. The answer key goes to a separate folder that the critic must not open.

    python tools/blind_pair.py --ours shots/alley.jpg --reference ../refs/x.jpg --name alley_1
"""
import argparse
import json
import logging
import secrets
from pathlib import Path

from PIL import Image, ImageOps

LOG = logging.getLogger("blind_pair")
SIZE = (1280, 660)


def prepare(path: str) -> Image.Image:
    """Crop the bottom strip, where press shots carry a logo, and fit to the common size."""
    image = Image.open(path).convert("RGB")
    image = image.crop((0, 0, image.width, int(image.height * 0.89)))
    return ImageOps.fit(image, SIZE, Image.Resampling.LANCZOS)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ours", required=True)
    parser.add_argument("--reference", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--out", default="/home/user/blind")
    parser.add_argument("--keys", default="/home/user/blind_keys")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    out, keys = Path(args.out), Path(args.keys)
    out.mkdir(parents=True, exist_ok=True)
    keys.mkdir(parents=True, exist_ok=True)
    ours_first = bool(secrets.randbelow(2))
    first, second = (args.ours, args.reference) if ours_first else (args.reference, args.ours)
    prepare(first).save(out / f"{args.name}_A.jpg", quality=90)
    prepare(second).save(out / f"{args.name}_B.jpg", quality=90)
    (keys / f"{args.name}.json").write_text(json.dumps({"ours": "A" if ours_first else "B", "ours_path": args.ours,
                                                         "reference": args.reference}))
    LOG.info("wrote %s_A.jpg and %s_B.jpg", out / args.name, out / args.name)


if __name__ == "__main__":
    main()
