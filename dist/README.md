# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 2.73 MB（2858905 bytes） |
| 還原後的 zip | 2.02 MB（2116330 bytes） |
| zip 的 SHA-256 | `613ba892efe0d58a00c4c05fd0bc78b2e83619cd2e0a194ebf52e802f70c81dc` |
| 對應的內容 | tree `fd80089bd210f593b64b9051a666b0326200f59a`（和這個檔案同一個 commit，不含 dist/） |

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
