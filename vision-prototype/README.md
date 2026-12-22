# S19 介绍视频 → 3D 棋子原型库实验

目标：验证「不需要训练 3D 检测器，用视频自动生成 3D 原型 + 冻结视觉编码器做相似度比对」的可行性。

> 注意：本目录的视频帧、切片、模型与结果均为本地实验产物，已从 Git 忽略；视频与切片来自 B 站视频，版权归原作者所有，不要公开分发。

## 已完成流程

1. `ocr-segments.mjs`：每 2 秒抽帧（`frames2s/`，共 583 帧），根据左侧单棋子面板 + 六边形棋子图标 OCR 自动切分 **88 个英雄介绍段**（`segments_raw.json`）。
2. `extract-crops.py`：通过视频中棋子血条下方 **3 个蓝色装备图标**做模板匹配，找到演示棋子，裁出 200×200 3D 切片。**77/88 个段**成功，共 **235 张切片**；同时裁出 88 张左侧六边形 2D 头像（`icon-crops/`）。
3. `download-icons.py`：下载 114 张 S19 官方 2D 英雄头像，用于跨模态测试。
4. `embed-eval.mjs`：用 **DINOv2-small（ONNX，int8/fp32）** 冻结编码器提取特征；CLS 向量归一化后做余弦相似度 Top-K。
   - 模型：`https://huggingface.co/onnx-community/dinov2-small`（`onnx/model_quantized.onnx` / `onnx/model.onnx`）
   - 运行时：`onnxruntime-node`（复用 tft-helper 锁文件里的版本）

## 关键结果

| 测试 | Top-1 | Top-5 | 样本数 |
|---|---|---|---|
| 视频六边形 2D 头像 → 官方 2D 头像（验证 OCR 标签/图标切片） | 77.3% (int8) / 85.2% (fp32) | 96.6% / 95.5% | 88 |
| 视频 3D 切片 → 官方 2D 头像（跨模态，不用视频 3D 原型） | 0.4% | ~5% | 235 |
| 视频 3D 切片 → 视频 3D 原型（奇数帧建库、偶数帧查询，类数约 71） | 48.9% (int8) / 50.0% (fp32) | 69.1% / 68.1% | 94 |
| 段级平均向量检索（多帧聚合） | 54.9% | 69.0% | 71 |
| 多查询切片投票检索（多帧聚合） | 53.5% | 73.2% | 71 |

切片裁剪窗口对比：默认 200×200（含血条+道具）约 49%；去掉血条只看下方躯干（150×140）48.9%；只裁 100×90 小躯干 39.4%。说明当前主要瓶颈不是裁剪范围这么简单。

## 结论

- **视频确实适合做自动标注数据源**：无需人工画框，能自动定位英雄、切出 3D 切片、自动建原型库；标签可靠度由 2D 头像→官方头像 85% 验证。
- **但“冻结 DINOv2 + 原始画面原型”的零样本比对目前不足以直接上线**：Top-1 只有 ~50%，Top-5 ~70%。需要继续提升：
  1. 官方 2D 头像不能直接作为 3D 原型（跨模态几乎为 0）；
  2. 视频 3D 切片中含大量特效、其他棋子、地面背景，训练/比对时需要更干净的目标框；
  3. 视频是测试服高清晰度演示，真实对局模型更小、视角固定、可能不同皮肤/画质，需要真实对局数据做域适配；
  4. 游戏中不存在视频里的“3 个蓝色道具锚点”——实战定位需要单独的血条/棋盘格检测器。

## 可行落地方案（建议下一步）

1. **视频自动预标注 + 轻量分类器微调**（MobileNetV3-Small / DINOv2 linear probe）：235 张切片只是起点；每个英雄 10~20 帧后微调比零样本原型更可靠。
2. **真实对局半自动采图**：用血条定位 + 商店/合奏/羁绊信息自动打标签，收集真实 2K 截图切片；用来验证和微调模型。
3. **运行时多帧融合 + 羁绊约束消歧**：单帧 Top-K 候选 + 左侧羁绊栏、商店购买追踪进行全局约束，能显著提高最终识别率。
4. 注意版权：视频、切片、模型权重不要提交到仓库；仅在本地实验与验证。

## 复跑命令

```powershell
# 0) 抽帧（视频根目录下）
ffmpeg -i s19介绍视频.mp4 -vf "fps=1/2" -q:v 2 vision-prototype/frames2s/f_%04d.jpg

# 1) 自动切段并 OCR
pnpm exec node vision-prototype/ocr-segments.mjs

# 2) 裁 3D 切片 / 2D 图标
& 'F:\anaconda3\python.exe' vision-prototype/extract-crops.py

# 3) 下载官方 2D 头像
& 'F:\anaconda3\python.exe' vision-prototype/download-icons.py

# 4) 下载 DINOv2-small ONNX（见上文 URL，放到 vision-prototype/models/）
$env:MODEL='vision-prototype/models/dinov2-small-quantized.onnx'
node vision-prototype/embed-eval.mjs
```

相关结果 JSON：`vision-prototype/results/eval-summary.json`、`eval-summary-fp32.json`、`eval-summary-seg.json`。
