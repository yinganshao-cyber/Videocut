# -*- coding: utf-8 -*-
"""下载香港身份宣传片「医疗」段落候选素材到 D:/Videocut/videos/ (med_ 前缀)。
Pexels: /download/video/<ID>/ 端点，需带 UA + Referer（302 重定向到 videos.pexels.com）。
Pixabay: CDN 直链直接下。
"""
import subprocess, os

OUT = "D:/Videocut/videos"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
REF = "https://www.pexels.com/"

# (pexels_id, 输出文件名)
PEXELS = [
    ("6151283",  "med_hospital_interior.mp4"),
    ("5203512",  "med_ward_equipment.mp4"),
    ("6130026",  "med_nurse_checking.mp4"),
    ("6130537",  "med_nurse_doctor_check.mp4"),
    ("36561039", "med_operating_room.mp4"),
    ("5971052",  "med_hospital_building.mp4"),
    ("6129925",  "med_nurse_wheelchair.mp4"),
    ("30141957", "med_patient_meal.mp4"),
    ("6207662",  "med_patient_iv_drip.mp4"),
    ("6688063",  "med_nurse_injection.mp4"),
]

# (cdn_url, 输出文件名)
PIXABAY = [
    ("https://cdn.pixabay.com/video/2022/12/17/143376-782178665_large.mp4", "med_medical_health_doctor1.mp4"),
    ("https://cdn.pixabay.com/video/2022/12/17/143379-782178675_large.mp4", "med_medical_health_doctor2.mp4"),
    ("https://cdn.pixabay.com/video/2021/02/28/66602-518836695_large.mp4",  "med_hospital_clinic1.mp4"),
    ("https://cdn.pixabay.com/video/2021/02/28/66600-518836678_large.mp4",  "med_hospital_clinic2.mp4"),
    ("https://cdn.pixabay.com/video/2021/02/28/66598-518836673_large.mp4",  "med_nurse_clinic.mp4"),
    ("https://cdn.pixabay.com/video/2020/09/13/49809-458438857_large.mp4",  "med_doctor_xray_nurse.mp4"),
]

def curl(url, out, ref=None, timeout=300):
    cmd = ["curl", "-s", "-L", "-A", UA, "--connect-timeout", "20", "-m", str(timeout)]
    if ref:
        cmd += ["-e", ref]
    cmd += ["-o", out, url]
    r = subprocess.run(cmd, capture_output=True, text=True)
    return os.path.getsize(out) if os.path.exists(out) else 0

def is_video(path):
    try:
        with open(path, "rb") as f:
            head = f.read(16)
        # MP4 ftyp box
        return head[4:8] == b"ftyp" or head[:4] == b"\x00\x00\x00\x18" or b"ftyp" in head
    except Exception:
        return False

def main():
    os.makedirs(OUT, exist_ok=True)
    print("=== Pexels ===")
    for pid, name in PEXELS:
        out = os.path.join(OUT, name)
        url = f"https://www.pexels.com/download/video/{pid}/"
        for attempt in range(1, 4):
            sz = curl(url, out, REF)
            if sz > 100_000 and is_video(out):
                print(f"  OK  {name:32s} {sz//1024:7d} KB")
                break
            else:
                print(f"  .. retry {attempt} {name} ({sz} bytes)")
        else:
            print(f"  FAIL {name} (pid={pid})")
    print("=== Pixabay ===")
    for url, name in PIXABAY:
        out = os.path.join(OUT, name)
        for attempt in range(1, 4):
            sz = curl(url, out, timeout=300)
            if sz > 100_000 and is_video(out):
                print(f"  OK  {name:32s} {sz//1024:7d} KB")
                break
            else:
                print(f"  .. retry {attempt} {name} ({sz} bytes)")
        else:
            print(f"  FAIL {name}")

if __name__ == "__main__":
    main()
