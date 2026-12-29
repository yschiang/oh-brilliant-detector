#!/bin/sh
# 把「現在暫存的版本」打包成 zip，再轉成 Base64 文字檔，放在 dist/。
# 用法：先 git add 要提交的東西，再跑 sh tools/make_dist.sh，最後一起 commit。
# dist/ 自己不會被包進 zip（.gitattributes 裡的 export-ignore）。
set -e
cd "$(git rev-parse --show-toplevel)"
git add .gitattributes
tree=$(git write-tree)
mkdir -p dist
tmp=$(mktemp -d)
git archive --format=zip -o "$tmp/pack.zip" "$tree"
base64 -w 76 "$tmp/pack.zip" > dist/early-detection-lab.zip.b64
zipbytes=$(wc -c < "$tmp/pack.zip"); b64bytes=$(wc -c < dist/early-detection-lab.zip.b64)
sum=$(sha256sum "$tmp/pack.zip" | cut -d' ' -f1)
mb() { awk "BEGIN{printf \"%.2f\", $1/1048576}"; }
cat > dist/README.md <<EOT
# Base64 版本

[\`early-detection-lab.zip.b64\`](early-detection-lab.zip.b64) 是整個資料夾的 zip（只少 dist/ 自己），轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | $(mb $b64bytes) MB（$b64bytes bytes） |
| 還原後的 zip | $(mb $zipbytes) MB（$zipbytes bytes） |
| zip 的 SHA-256 | \`$sum\` |
| 對應的內容 | tree \`$tree\`（和這個檔案同一個 commit，不含 dist/） |

## 還原

Linux、macOS：

\`\`\`
base64 -d early-detection-lab.zip.b64 > early-detection-lab.zip
sha256sum early-detection-lab.zip
\`\`\`

Windows：

\`\`\`
certutil -decode early-detection-lab.zip.b64 early-detection-lab.zip
certutil -hashfile early-detection-lab.zip SHA256
\`\`\`

SHA-256 要和上表一樣。解開之後先讀 \`HANDOFF.md\`。
EOT
rm -rf "$tmp"
git add dist
echo "Base64: $(mb $b64bytes) MB   zip: $(mb $zipbytes) MB   sha256: $sum"
