#!/usr/bin/env python3
"""Fetch image data from blog posts for victor-album."""

from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
import struct
import time
import urllib.request

from bs4 import BeautifulSoup

BLOG_BASE = "https://victor42.eth.limo"
SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_DIR = os.path.join(SRC_DIR, "data")
USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"

ARTICLES = [
    "trip-to-nanjing",
    "yunhe-terraces-she-township-self-driving-tour",
    "trip-to-weihai",
    "trip-to-xi-an",
    "trip-to-xishuangbanna",
    "trip-to-zhuhai-and-macao",
    "3596",
    "3580",
    "inner-mongolia-north-ningxia-self-driving-tour",
    "a-revisit-to-dunhuang",
    "1870",
    "zhejiang-surveying-mapping-and-geoinformation-museum",
    "3617",
    "trip-to-jinyun-xiandu",
    "trip-to-zhoushan",
]

ALT_FILTER_KEYWORDS = [
    "表情包", "搞笑", "恶搞", "简笔", "搞怪",
    "截图", "卡片截图",
    "开支明细", "开支构成", "消费明细",
    "开支分类构成", "账单明细",
    "条形图",
    "每笔开销",
]


def read_url(url, timeout=30, retries=3):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except Exception as e:
            print(f"  Error fetching {url} (attempt {attempt}/{retries}): {e}")
            if attempt < retries:
                time.sleep(2 * attempt)
    return None


def parse_image_size(data):
    """Parse (width, height) from WebP, PNG, GIF, or JPEG header bytes."""
    if len(data) >= 30 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8X" and len(data) >= 30:
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            return w, h
        if chunk == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
            w = struct.unpack_from("<H", data, 26)[0] & 0x3FFF
            h = struct.unpack_from("<H", data, 28)[0] & 0x3FFF
            return w, h
        if chunk == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
            b0, b1, b2, b3 = data[21:25]
            w = 1 + (((b1 & 0x3F) << 8) | b0)
            h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
            return w, h
    if len(data) >= 24 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack_from(">II", data, 16)
    if len(data) >= 10 and data[:6] in (b"GIF87a", b"GIF89a"):
        return struct.unpack_from("<HH", data, 6)
    if len(data) >= 4 and data[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3):
                h, w = struct.unpack_from(">HH", data, i + 5)
                return w, h
            if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            if i + 4 > len(data):
                break
            seg_len = struct.unpack_from(">H", data, i + 2)[0]
            i += 2 + seg_len
    return None


def probe_image_size(url, timeout=15):
    """Fetch image header via HTTP Range and return (width, height) or None."""
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": USER_AGENT, "Range": "bytes=0-65535"}
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read(65536)
            size = parse_image_size(data)
            if size:
                return size
        except Exception:
            if attempt == 1:
                return None
    return None


def populate_image_dimensions(results, dim_cache):
    """Fill width/height for images using cached values and concurrent Range probes."""
    missing_urls = set()
    for r in results:
        for img in r.get("images", []):
            src = img.get("src", "")
            if src in dim_cache:
                img["width"], img["height"] = dim_cache[src]
            elif src:
                missing_urls.add(src)

    if not missing_urls:
        return

    print(f"\nProbing dimensions for {len(missing_urls)} new images...")
    probed = {}
    with ThreadPoolExecutor(max_workers=16) as pool:
        futs = {pool.submit(probe_image_size, u): u for u in missing_urls}
        for fut in as_completed(futs):
            url = futs[fut]
            size = fut.result()
            if size:
                probed[url] = size

    for r in results:
        for img in r.get("images", []):
            size = probed.get(img.get("src"))
            if size:
                img["width"], img["height"] = size
    print(f"  Probed {len(probed)}/{len(missing_urls)} image dimensions")


def extract_section_images(html):
    soup = BeautifulSoup(html, "html.parser")
    images = []
    section = soup.find("section", class_="article-content")
    if not section:
        article = soup.find("article")
        if article:
            section = article.find("section")
    if not section:
        return images
    for img in section.find_all("img"):
        src = img.get("src", "")
        alt = img.get("alt", "")
        if src.startswith("https://cdn.victor42.work/posts/"):
            images.append({"src": src, "alt": alt})
    return images


def extract_date(html):
    soup = BeautifulSoup(html, "html.parser")
    time_tag = soup.find("time")
    if time_tag and time_tag.get("datetime"):
        return time_tag["datetime"]
    meta = soup.find("meta", attrs={"property": "article:published_time"})
    if meta and meta.get("content"):
        return meta["content"]
    return None


def extract_title(html):
    soup = BeautifulSoup(html, "html.parser")
    title_tag = soup.find("title")
    if title_tag:
        return title_tag.get_text(strip=True)
    og_title = soup.find("meta", attrs={"property": "og:title"})
    if og_title and og_title.get("content"):
        return og_title["content"].strip()
    return None


def extract_cover(html):
    soup = BeautifulSoup(html, "html.parser")
    og_image = soup.find("meta", attrs={"property": "og:image"})
    if og_image and og_image.get("content"):
        return og_image["content"]
    return None


def should_filter_by_alt(alt_text):
    alt_lower = alt_text.lower()
    for keyword in ALT_FILTER_KEYWORDS:
        if keyword.lower() in alt_lower:
            return keyword
    return None


def filter_images(images):
    kept = []
    filtered_count = 0
    for img in images:
        alt = img.get("alt", "")
        alt_reason = should_filter_by_alt(alt)
        if alt_reason:
            filtered_count += 1
            print(f"    [FILTER] alt '{alt_reason}': {alt[:40]}")
            continue
        kept.append(img)
    return kept, filtered_count


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    output_path = os.path.join(OUTPUT_DIR, "articles.json")
    cached = {}
    dim_cache = {}
    if os.path.exists(output_path):
        try:
            with open(output_path, "r", encoding="utf-8") as f:
                for item in json.load(f):
                    if item.get("slug") and item.get("image_count", 0) > 0:
                        cached[item["slug"]] = item
                    for img in item.get("images", []):
                        if img.get("src") and img.get("width") and img.get("height"):
                            dim_cache[img["src"]] = (img["width"], img["height"])
        except Exception:
            pass

    results = []
    total_filtered = 0

    for slug in ARTICLES:
        url = f"{BLOG_BASE}/post/{slug}/"
        print(f"\nFetching: {url}")

        html = read_url(url)
        if not html:
            if slug in cached:
                print(f"  FAILED to fetch; keeping cached entry ({cached[slug]['image_count']} images)")
                results.append(cached[slug])
            else:
                print(f"  FAILED to fetch")
                results.append({
                    "slug": slug, "title": slug, "url": url,
                    "date": None, "cover": None, "images": [], "image_count": 0,
                    "error": "fetch_failed"
                })
            continue

        title = extract_title(html) or slug
        images = extract_section_images(html)
        date = extract_date(html)
        cover = extract_cover(html)

        print(f"  Title: {title}")
        print(f"  Extracted {len(images)} images, filtering...")
        kept_images, filtered_count = filter_images(images)
        total_filtered += filtered_count
        print(f"  Kept {len(kept_images)}/{len(images)} images (filtered {filtered_count})")

        result = {
            "slug": slug,
            "title": title,
            "url": url,
            "date": date,
            "cover": cover,
            "images": kept_images,
            "image_count": len(kept_images),
        }
        results.append(result)
        time.sleep(0.3)

    populate_image_dimensions(results, dim_cache)
    results.sort(key=lambda x: x.get("date") or "", reverse=True)

    print(f"\n=== Summary ===")
    total = 0
    for r in results:
        print(f"  {r['title']}: {r['image_count']} images ({r.get('date', 'no date')})")
        total += r['image_count']
    print(f"  Total: {total} images (filtered {total_filtered})")

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
    print(f"\nSaved to {output_path}")


if __name__ == "__main__":
    main()
