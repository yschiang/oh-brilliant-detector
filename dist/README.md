# Base64 版本

`early-detection-lab.zip.b64` 是整包工具的 zip，轉成純文字（Base64，每行 76 個字）。

| 項目 | 數字 |
|---|---|
| Base64 文字檔 | 3.51 MB（3675843 bytes） |
| 還原後的 zip | 2.60 MB（2721078 bytes） |
| zip 的 SHA-256 | `96843d183c38867baced05b10dae8c4e21f6190176b7f55c02f3fbfd468acfa4` |
| 對應的內容 | tree `f8a158f6a2e1e78ea3ce7ad7a1fdecfaabb29ac6`（和這個檔案同一個 commit，不含 dist/） |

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
