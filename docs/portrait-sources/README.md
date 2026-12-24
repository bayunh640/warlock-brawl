# 角色图源

这里保留 v1.3 的四张原始 JPEG。游戏内使用同名 512 × 512 WebP，方便复用浏览器缓存。未引入第三方图像。根目录运行以下命令可以重新生成网页用图，需要带 libwebp 的 FFmpeg。

```sh
for src in docs/portrait-sources/*.jpg; do
  name=$(basename "$src" .jpg)
  ffmpeg -i "$src" -vf scale=512:512:flags=lanczos -c:v libwebp -quality 84 -compression_level 5 -map_metadata -1 -an "public/portraits/$name.webp"
done
```

`public/crest.svg`、标题页的星盘和图标、体素翼及帽饰均为本次项目内绘制。
