# -*- coding: utf-8 -*-
"""下载香港金融交易场景素材到 D:/Videocut/videos/（fin_ 前缀）"""
import os, time, urllib.request

OUT_DIR = "D:/Videocut/videos"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
REFERER = "https://www.pexels.com/"

# (pexels 下载ID, 本地文件名, 说明)
ITEMS = [
    (7579943,  "fin_stock_exchange_floor",   "股票交易所交易大厅/行情"),
    (38412247, "fin_trading_multi_monitors", "多屏股市数据分析"),
    (38055932, "fin_trading_desk",           "股票交易台显示器组合"),
    (38557069, "fin_market_display",         "股市动态行情显示屏"),
    (38711951, "fin_screen_stock_data",      "电脑屏幕上的股市数据"),
    (7579945,  "fin_man_analyzing_stocks",   "男子分析股市看盘"),
    (30289540, "fin_interactive_analysis",   "交互屏分析股市走势"),
    (8348727,  "fin_businessman_explain",    "商务人士讲解屏幕行情"),
    (38905453, "fin_counting_cash",          "桌上清点纸币现金交易"),
    (6192867,  "fin_card_payment",           "女子银行卡支付"),
]

def download(vid, name, desc):
    url = f"https://www.pexels.com/download/video/{vid}/"
    dest = os.path.join(OUT_DIR, name + ".mp4")
    if os.path.exists(dest) and os.path.getsize(dest) > 5000:
        print(f"  [跳过] {name} 已存在")
        return True
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": REFERER})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            data = r.read()
        if len(data) < 5000:
            print(f"  [失败] {name} 太小 ({len(data)}B)")
            return False
        with open(dest, "wb") as f:
            f.write(data)
        print(f"  [OK] {name} ({len(data)//1024}KB) {desc}")
        return True
    except Exception as e:
        print(f"  [错误] {name}: {e}")
        return False

if __name__ == "__main__":
    os.makedirs(OUT_DIR, exist_ok=True)
    ok = 0
    for vid, name, desc in ITEMS:
        if download(vid, name, desc):
            ok += 1
        time.sleep(0.6)  # 轻微限速，避免限流
    print(f"\n完成：{ok}/{len(ITEMS)} 成功")
