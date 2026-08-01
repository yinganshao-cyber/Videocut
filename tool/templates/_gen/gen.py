# -*- coding: utf-8 -*-
"""组装 20 个 9:16 模板 + 视频背景配色指南。从 _gen/ 片段读取，写到 templates/。"""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATES = os.path.join(os.path.dirname(HERE))  # tool/templates


def read(p):
    with open(os.path.join(HERE, p), encoding='utf-8') as fh:
        return fh.read()


def split_blocks(text):
    """按 /*=== key ===*/ 切分为 {key: body}。"""
    out = {}
    for m in re.finditer(r'/\*=== (\w+) ===\*/\s*\n([\s\S]*?)(?=\n/\*=== |\Z)', text):
        out[m.group(1)] = m.group(2).strip()
    return out


# ---------- 主题文案（按类型 schema） ----------
THEME = {
    "view": {
        "width": 684, "height": 1216, "accent": "", "bgImage": "",
        "kicker": "OPTIONS · 个股场外期权科普",
        "title1": "什么是个股", "title2": "场外期权？", "subtitle": "买方视角 · 一张图看懂",
        "lead": "场外期权（OTC Option）是券商与合格投资者一对一达成的定制化合约——"
                "你不买股票，而是买一份「未来以约定价格买卖某只股票」的权利。",
        "points": [
            "权利而非义务：付权利金，获得买入 / 卖出选择权",
            "损失封顶：最大亏损 = 已付权利金，不会穿仓",
            "杠杆灵活：用少量权利金撬动大额市值上涨",
            "标的定制：可针对单只个股设计专属合约条款"
        ],
        "quote": "花小钱买一个「选择权」，最坏也只是损失权利金。",
        "risk": "场外期权仅面向合格投资者，合约由券商定制。本文为工具逻辑科普，不构成投资建议。"
    },
    "data": {
        "width": 684, "height": 1216, "accent": "", "bgImage": "",
        "kicker": "HONG KONG · 身份规划数据",
        "title1": "香港身份", "title2": "到底有哪些优势", "subtitle": "7 项核心权益 · 数据透视",
        "kpis": [
            {"k": "利得税率", "v": "15%", "warn": False},
            {"k": "进口关税", "v": "0", "warn": False},
            {"k": "免签国家", "v": "171", "warn": False},
            {"k": "QS 前 100", "v": "5 所", "warn": False}
        ],
        "bars": [
            {"lab": "税务自由度", "val": 92, "max": 100, "down": False},
            {"lab": "资产流动性", "val": 88, "max": 100, "down": False},
            {"lab": "教育通道", "val": 80, "max": 100, "down": False},
            {"lab": "医疗可及", "val": 76, "max": 100, "down": False}
        ],
        "insight": "低税率 + 自由港 + 国际护照，使香港身份成为全球资产配置与子女教育的高杠杆跳板。",
        "risk": "身份规划涉及法律与税务合规，本文数据仅作科普参考，请以官方政策为准。"
    },
    "compare": {
        "width": 684, "height": 1216, "accent": "", "bgImage": "",
        "kicker": "COMPARE · 三种工具差异",
        "title1": "个股场外期权", "title2": "股票 / 期货 差异", "subtitle": "杠杆 · 风险 · 策略 三维度",
        "cols": [
            {"name": "个股场外期权", "tag": "灵活 · 封顶"},
            {"name": "股票", "tag": "持有 · 分红"},
            {"name": "期货", "tag": "高杠杆 · 双向"}
        ],
        "rows": [
            {"dim": "最大亏损", "a": "权利金", "b": "本金", "c": "可穿仓", "better": "a"},
            {"dim": "资金占用", "a": "低", "b": "高", "c": "中", "better": "a"},
            {"dim": "杠杆倍数", "a": "高", "b": "无", "c": "极高", "better": "a"},
            {"dim": "到期约束", "a": "有", "b": "无", "c": "有", "better": "b"},
            {"dim": "策略空间", "a": "丰富", "b": "单一", "c": "中等", "better": "a"}
        ],
        "note": "三者非替代关系：期权适合「小本金博大波动」，股票适合长期持有，期货适合方向 + 杠杆交易。",
        "risk": "不同工具风险收益结构差异显著，请按自身风险承受能力选择，本文不构成投资建议。"
    },
    "notice": {
        "width": 684, "height": 1216, "accent": "", "bgImage": "",
        "kicker": "ZHENGXING · 开业礼遇",
        "title1": "正兴投资", "title2": "7/31 香港启航", "subtitle": "个股场外期权业务 · 限时福利",
        "notice": "经香港证监会核准，正兴投资（香港）将于 2026/7/31 正式开启个股场外期权经纪业务。"
                  "开业首月推出以下专属礼遇——",
        "benefits": [
            "新开户即赠 5 万港元期权权利金体验额度",
            "首笔交易佣金全免，并享 0 保证金试用通道",
            "老客户推荐好友开户，双方各得 1 万港元券",
            "开业周每日前 20 名预约，专享 1v1 策略顾问"
        ],
        "cta": "活动时间：2026/7/31 – 2026/8/31 · 名额有限，先到先得",
        "risk": "活动最终解释权归正兴投资（香港）所有。期权交易有风险，入市需谨慎，本文为案例模板。"
    }
}

SKINS = ["gold", "blue", "emerald", "crimson", "minimal"]
TYPES = ["view", "data", "compare", "notice"]

HEAD = ('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n'
        '<meta charset="UTF-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n'
        '<title>9:16 动态海报</title>\n'
        '<link rel="preconnect" href="https://fonts.googleapis.com" />\n'
        '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n'
        '<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;700;900&family=Noto+Sans+SC:wght@300;400;500;700;900&family=ZCOOL+XiaoWei&family=Chakra+Petch:wght@400;600;700&display=swap" rel="stylesheet" />\n'
        '<style>\n')

POSTER_DIVS = ('<div class="poster" id="poster">\n'
              '  <div id="bgImage"></div>\n  <div id="bgVideos"></div>\n'
              '  <div class="pz-ovl"></div>\n  <div class="pz-grain"></div>\n'
              '  <div class="pz-frame"></div>\n  <div class="pz-shine"></div>\n'
              '  <div class="pz-deco pz-deco-dot"></div>\n</div>\n')


def main():
    style = read('style.css')
    skins = split_blocks(read('skins.css'))
    common = read('common.js')
    renders = split_blocks(read('render.js'))
    ctop, cbot = common.split('/*__RENDER__*/', 1)
    ctop = ctop.strip() + '\n'
    cbot = cbot.strip() + '\n'

    generated = []
    for si, skin in enumerate(SKINS):
        for ti, typ in enumerate(TYPES):
            # 套件命名：template_{套件}_{件}
            #   套件 = 皮肤视觉系统序号 01..05 (gold/blue/emerald/crimson/minimal)
            #   件   = 子类型序号     01..04 (view/data/compare/notice)
            name = 'template_%02d_%02d.html' % (si + 1, ti + 1)
            j = json.dumps(THEME[typ], ensure_ascii=False, indent=2)
            j = re.sub(r'\n\}$', '\n  }', j)  # 闭合括号缩进 2 空格以匹配 build_poster 正则
            poster_block = 'const POSTER = ' + j + ';'
            html = (HEAD + style + '\n' + skins[skin] + '\n</style></head><body>\n'
                    + POSTER_DIVS
                    + '<script src="/app/html-to-image.js?v=2"></script>\n'
                    + '<script>\n' + ctop.replace('__SKIN__', skin)
                    + poster_block + '\n' + renders[typ] + '\n' + cbot
                    + '</script>\n'
                    + '<script src="/app/html-to-image.js?v=2"></script>\n'
                    + '<script src="/app/poster-bridge.js?v=2"></script>\n'
                    + '</body>\n</html>\n')
            with open(os.path.join(TEMPLATES, name), 'w', encoding='utf-8') as fh:
                fh.write(html)
            generated.append(name)
    print('生成模板:', len(generated))
    for g in generated:
        print('  ', g)

    write_guide(TEMPLATES)


def write_guide(TEMPLATES):
    md = GUIDE_MD
    path = os.path.join(TEMPLATES, '视频背景配色指南.md')
    with open(path, 'w', encoding='utf-8') as fh:
        fh.write(md)
    print('生成指南:', path)


GUIDE_MD = """# 9:16 动态海报 · 视频背景配色指南

本工具共 **5 套设计套件**（suite），每套件 = 一个皮肤(视觉系统) + 其 **4 件元素模板**
（观点叙述 view / 数据分析 data / 方案对比 compare / 信息通知 notice）。
命名规则：`template_{套件}_{件}`，套件 01–05 = 金 / 蓝 / 翡翠 / 绯红 / 极简，件 01–04 = view/data/compare/notice。
例如蓝色套件即 `template_02_01`(view) … `template_02_04`(notice)。参考时以「整套件」为单位取元素自由组合。
海报正文都是「玻璃框 + 半透明深色」叠在**背景视频**之上，因此视频的色彩、亮度、对比
直接决定文字可读性与整体质感。本文说明每套皮肤应搭配的视频背景色彩风格。

> 通用铁律：背景视频必须**偏暗、低饱和、无强高光块**，文字（白/浅金）才能清晰；
> 若视频过亮，请调高工具栏「玻璃框透明度」或提高背景滤镜暗度。

## 1. 套件01 · 鎏金（gold，template_01_01–template_01_04）
- **主色**：暖金 / 香槟金，深色木褐、墨黑背景。
- **适合视频**：暖光城市夜景、烛光 / 灯光摇曳、金色粒子上升、晚霞余晖、金融大屏暖色调。
- **亮度/对比**：中低亮度（整体偏暗），避免大面积纯白高光（会冲掉金色标题）。
- **禁忌**：冷蓝医疗事故感、荧光绿、高饱和红；与金色冲突且显廉价。
- **示例**：缓慢推进的灯火通明交易大厅、暖色光斑虚化背景。

## 2. 套件02 · 智蓝（blue，template_02_01–template_02_04）
- **主色**：电光蓝 / 冰蓝，深海军蓝、近黑背景。
- **适合视频**：科技数据流、蓝色光网流动、星空 / 极光、冷调城市航拍、芯片纹理。
- **亮度/对比**：中低亮度，蓝色调统一；可保留少量青色高光作"科技感"。
- **禁忌**：暖橙黄大面积色块（与蓝互补冲突）、杂乱红绿。
- **示例**：深蓝背景中流动的发光数据线、缓慢旋转的蓝色地球/网格。

## 3. 套件03 · 翡翠（emerald，template_03_01–template_03_04）
- **主色**：翡翠绿 / 薄荷绿，深森林绿、墨绿背景。
- **适合视频**：自然生长（枝叶舒展、水波）、绿色光晕、清新的草地 / 竹林摇曳、环保主题。
- **亮度/对比**：中低亮度，绿色调为主；可带一点暖阳做点缀但不要抢戏。
- **禁忌**：艳红、荧光黄（与绿互补刺眼）、灰暗无生气的画面。
- **示例**：微距绿叶上的水珠、缓慢流动的深绿光带。

## 4. 套件04 · 绯红（crimson，template_04_01–template_04_04）
- **主色**：绯红 / 玫红，深酒红、近黑背景，能量感强。
- **适合视频**：红调光效、火焰/火花虚化、霓虹夜景、脉搏般跳动的红光、盛典氛围。
- **亮度/对比**：中低亮度，红色主导；高对比的红色光斑能强化"势能/优惠"情绪。
- **禁忌**：大面积荧光绿（红绿互补刺眼）、过于甜腻的粉。
- **示例**：暗场中缓缓扫过的红色光束、开业/庆典的红色光晕。

## 5. 套件05 · 极简（minimal，template_05_01–template_05_04）
- **主色**：近白 / 浅灰，深灰或纯黑背景，克制无彩。
- **适合视频**：抽象雾面、缓慢飘移的灰阶云、极简几何运动、低饱和任何色温的柔光。
- **亮度/对比**：**最依赖视频安静**——画面要干净、留白感强；文字靠细描边保证可读。
- **禁忌**：花哨、高饱和、信息量大的视频（会破坏极简调性）。
- **示例**：缓慢呼吸的灰白色雾、极简线条流动。

## 搭配速查表
| 皮肤 | 推荐视频色调 | 亮度 | 避开的色 |
|------|--------------|------|----------|
| 鎏金 gold | 暖金 / 暖光夜景 | 中低 | 冷蓝、荧光绿 |
| 智蓝 blue | 电光蓝 / 星空 / 数据流 | 中低 | 暖橙黄块 |
| 翡翠 emerald | 翡翠绿 / 自然生长 | 中低 | 艳红、荧光黄 |
| 绯红 crimson | 绯红 / 红调光效 | 中低 | 荧光绿 |
| 极简 minimal | 灰阶 / 柔光抽象 | 中低·安静 | 高饱和花哨 |

> 所有皮肤在合成 MP4 时都会叠加统一的电影感滤镜（暗角 + 颗粒 + 向皮肤色 tint），
> 因此素材即使略有偏差，成片也会被拉回该皮肤的色彩氛围。
"""

if __name__ == '__main__':
    main()
