"""Generate synthetic OCR fixtures. No original data, network, or random input."""
import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageFilter

TEXT = [
    "Phiếu kiểm kho – Stock check",
    "Đối chiếu hàng hóa và hóa đơn",
    "Supplier: Fresh Green Produce",
    "Mã đơn: PO-2026-1038",
    "Số lượng thực nhận: 32 hộp",
    "Delivered quantity: 32 boxes",
    "Hàng chưa giao: 5 thùng",
    "Balance due: 17.500 VND",
    "Báo cáo chất lượng • Quality review",
    "Kiểm tra ngày hết hạn và số lô",
    "Ngày giao: 31/12/2026",
    "Không tự ý sửa số liệu.",
]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--carlito", type=Path, required=True,
                        help="Carlito Regular TTF")
    parser.add_argument("--caveat", type=Path, required=True,
                        help="Caveat Regular TTF")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    for name in ("dark", "blur", "hand", "printed"):
        w, h = 1160, 760
        if name == "dark":
            im = Image.new("RGB", (w, h), "#161a20")
        elif name == "blur":
            im = Image.new("RGB", (w, h))
            im.putdata([
                (int(177 + 47*x/w + 12*y/h),
                 int(181 + 47*x/w + 12*y/h),
                 int(181 + 47*x/w + 12*y/h))
                for y in range(h) for x in range(w)
            ])
        else:
            im = Image.new("RGB", (w, h), "#f7f4e9" if name == "hand" else "white")
        d = ImageDraw.Draw(im)
        gt = []
        for i, t in enumerate(TEXT):
            x, y = 42 + (i % 2)*12, 28 + i*59
            if name == "dark":
                size = 24 if i % 3 == 0 else 20
                col = ["#c8cbd0", "#676f7c", "#8d98a1"][i % 3]
            elif name == "blur":
                size = 25 if i % 3 == 0 else 19
                col = ["#444950", "#747a81", "#5a6068"][i % 3]
            elif name == "hand":
                size = 33 if i % 3 == 0 else 30
                col = ["#30466e", "#506080", "#304066"][i % 3]
            else:
                size = 25 if i % 3 == 0 else 19
                col = "#252525"
            f = ImageFont.truetype(str(args.caveat if name == "hand" else args.carlito), size)
            d.text((x, y), t, font=f, fill=col)
            gt.append({"text": t, "bbox": d.textbbox((x, y), t, font=f)})
        if name == "blur":
            im = im.filter(ImageFilter.GaussianBlur(1.1))
        if name == "hand":
            im = im.filter(ImageFilter.GaussianBlur(.4))
        im.save(args.out / (name + ".png"))
        (args.out / (name + "-gt.json")).write_text(
            json.dumps(gt, ensure_ascii=False), encoding="utf-8"
        )


if __name__ == "__main__":
    main()
