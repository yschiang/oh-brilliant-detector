# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 4.56 MB（4777559 bytes） |
| 還原後的 zip | 3.37 MB（3536634 bytes） |
| zip 的 SHA-256 | `03760877554bd1ed3634a24efe0407fa65e3d8ae964393cf2d093ee70ba5b03f` |
| 對應的內容 | tree `0524423e331e5506626d1d28993559a54e94a45d`（和這個檔案同一個 commit，不含 dist/） |

## 還原

Linux、macOS：

```
base64 -d early-detection-lab.zip.b64 > early-detection-lab.zip
sha256sum early-detection-lab.zip
```

Windows：

```
certutil -decode early-detection-lab.zip.b64 early-detection-lab.zip
certutil -hashfile early-detection-lab.zip SHA256
```

SHA-256 要和上表一樣。解開之後先讀 `HANDOFF.md`。
