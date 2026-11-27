# 云隘山道 · Mist Pass

骑摩托沿山路驶上石堤，看水库从晴昼、夕照转入风雨和月夜。打开即开始骑行，每 56 秒经历一轮天气变化。支持桌面和触屏，需要 WebGL 2。

**[进入试玩 · Play Mist Pass](https://n0tanti.github.io/cloud-pass-ride/)**

| 操作 | 输入 |
| --- | --- |
| 环顾、恢复跟车 | 拖动或方向键；双击画面或按 Home 复位 |
| 拉宽或收紧镜头 | 滚轮、双指捏合或 − / + |
| 暂停、继续 | 单击、轻点或空格 |
| 加速、左右移动 | 按住 W，A / D 调整横向位置 |
| 本机音乐 | 右下角音符选择 MP3，再点可静音。文件夹按钮可换曲。音频只在浏览器本机播放，随骑行暂停。 |

## 重建

在仓库根目录运行以下命令。线上构建使用 Node.js 24、Python 3.13 和 curl。首次构建下载七张环境原图，以及清单中的跑车、人物、服装与肤色素材，逐项核验 SHA-256，后续使用 `.cache/materials/` 缓存。用浏览器打开生成的 `dist/index.html` 即可离线试玩。

```powershell
python -m pip install -r requirements.txt
npm ci
npm run build
```

安装桌面 Chrome 和 FFmpeg 后可运行 `npm run preview:film`，生成同一页面前 26 秒的 720p、30 fps 无声预览 `dist/ride-preview.mp4`。可通过 `CHROME_PATH`、`FFMPEG_PATH` 指定可执行文件。

推送到 `main` 会触发 GitHub Actions 从源码构建，并将 `dist/index.html` 发布到 GitHub Pages。发布记录可在 [Actions](https://github.com/N0tANTi/cloud-pass-ride/actions/workflows/pages.yml) 查看。

本地生成预览后，可运行 `npm run score -- "music.mp3" 34.66`。最后一个参数是原曲入点秒数。工具按预览片长切段、测量响度、添加淡入淡出，生成配乐成片 `ride-scored.mp4` 和可在试玩中选择的 `ride-bgm.mp3`。发布工作流只上传试玩 HTML。

## 镜头与场景

- 路线以 320 米为一圈，里程持续累计。第 78 至 179 米是连续 S 弯石堤，桥面、车轮接触点、栏柱和桥拱共用一条曲线。入弯按速度和曲率计算倾角，跟车镜头降到后轮附近，随后升高，露出左侧水库。
- 开局约 65 公里/小时，第一次下桥后逐渐提速，直道最高约 112 公里/小时。第二次过桥采用低机位跟拍。路肩的流雾随里程和风漂移，掠过镜头的细线在画面边缘短暂出现，迎着夕阳时染上暖色。系统开启减少动态效果时，自动运镜、风线和近景拖影会关闭。
- 片元从深度还原空间位置，借助前一帧相机和路面位移计算近景拖影。骑手单独保护，远山、石柱和草叶因此有不同的清晰度和掠过速度。
- 三组天空摄影、实时三维云、谷雾和风中草籽共享光照与天气。下雨时车辙变暗、出现湿润反光，入夜后车灯和远处的城窗亮起。
- 骑手的夹克、内搭、牛仔裤、靴子和十指沿同一套骑姿骨架贴合车座、脚踏与握把。构建时烘焙骑姿，并在弯曲的肘、膝处细分布面、压出褶皱。
- 面部保留雀斑、唇色及独立眼部。领口内是头部转轴，入弯时会转头、修正倾角，骑行中会眨眼。鬓发与带透明纹理的马尾分层绘制。发根与头模共用同一变换，尾部左右与中央三组骨骼带动发束。发梢随车速抬起，过弯时向外甩，与路肩薄雾共用侧风方向。雨中发梢下垂，暂停时定格，系统开启减少动态效果时摆幅降低。
- 短披肩的领口沿夹克肩线固定，侧风和倾车带动左右下摆错时翻起，露出较暗的内面。布面的起伏由轻量网格实时计算。

## 参考与素材

跑车使用 Tevy 的 Sport Motorcycle，保留独立前后轮、轮毂、悬架和车身 PBR 纹理。头部、手、马尾和四件服装取自 CharacterCreator 固定版本的 MakeHuman 素材。面部肤色取自 Margaret Toigo 的雀斑皮肤贴图，构建时仅嵌入所需区域。[跑车](https://tevy.dev/models/sport-motorcycle) · [人物素材与许可](https://github.com/kblood/CharacterCreator/blob/852e48f316b90a0937234886630e4fb4cdfd1f78/LICENSE-NOTES.md) · [MakeHuman 皮肤包与作者](https://static.makehumancommunity.org/assets/assetpacks/skins01.html) · [固定来源与校验值](riding_models.json)

构图和交互参考 ThreeUI 的 Cloud Pass。鱼眼拉镜、循环地形视差及风中粒子的实现参考 MengTo 的三个说明。[试玩原作](https://threeui.com/cloud-pass) · [鱼眼拉镜](https://github.com/MengTo/Skills/tree/main/agent-skills/3d/scroll-fisheye-dolly-zoom) · [循环骑行](https://github.com/MengTo/Skills/tree/main/agent-skills/3d/endless-riding-parallax) · [粒子与云](https://github.com/MengTo/Skills/tree/main/agent-skills/3d/ride-particles-and-clouds)

天空摄影采用 Kloofendal 48d Partly Cloudy、Wasteland Clouds 和 Kloofendal Overcast 的 Pure Sky 版本。地表采用 Rock Face、Rocky Trail 和 Grass Ground，均由 Poly Haven 以 CC0 提供。原始下载地址和内容校验值保存在清单中。[素材清单](materials.json) · [许可](https://polyhaven.com/license)
