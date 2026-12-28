# @electerm/ssh2

[English](README.md) | [中文](README_CN.md)

> [ssh2](https://github.com/mscdex/ssh2) 的分支 —— 纯 JavaScript 实现的 SSH2 客户端与服务端模块，适用于 Node.js。

本库专为 **[electerm](https://github.com/electerm/electerm)** 设计并使用，electerm 是一款开源的终端 / SSH / SFTP / FTP / Telnet / 串口 / RDP / VNC / Spice 客户端，支持 Linux、Mac、Windows 和 Android。

## 安装

```bash
npm i @electerm/ssh2
```

## 额外特性

在原版 `ssh2` 基础上，本分支新增了以下特性：

### 算法协商错误

客户端或服务端连接在本地检测到算法不匹配时，会通过 `error` 事件发出 `NegotiationError`。
其 `remoteAlgorithms` 数组按对端发送的顺序列出协商失败的类别和方向所对应的算法名。
请将这些名称视为不可信输入。原有的错误消息、`handshake` 级别和 `fatal` 标记保持不变。

重新协商密钥时，对端可能在发送自己的算法列表前断开连接。此时发起端会收到常规的断开连接错误，
其中不包含对端的算法列表。

### 混合后量子密钥交换

运行环境提供原生 ML-KEM-768 和 X25519 时，客户端与服务端优先使用
`mlkem768x25519-sha256`。通过 X25519 和随包提供的 OpenSSH SNTRUP761
WebAssembly 实现，也支持 `sntrup761x25519-sha512` 及其别名
`sntrup761x25519-sha512@openssh.com`。默认列表将传统算法排在这些算法之后。
可用 `algorithms.kex` 自定义优先顺序。

### ML-DSA-44 + Ed25519 混合签名

运行环境支持 Ed25519 时，客户端和服务端可用
OpenSSH 混合密钥进行用户认证和主机签名。包括 ssh-agent 提供的公钥在内，
`utils.parseKey()` 会保留密钥原有的算法名。验签时两部分签名都必须有效。
如果运行环境（如 Node.js 16）缺少原生 ML-DSA-44 上下文支持，SSH2 会使用
`@noble/post-quantum` 完成 ML-DSA 运算。

使用 `utils.generateKeyPairSync('mldsa44-ed25519')` 生成适用于 OpenSSH 10.6
及以上版本的密钥。对于 OpenSSH 10.4 和 10.5 的实验格式，请使用
`'mldsa44-ed25519@openssh.com'`，并在对端启用该算法。异步接口
`utils.generateKeyPair()` 支持相同的名称。请选择与对端匹配的格式，
仅修改公钥文本开头的算法名无法转换密钥。

### SM2 / SM3 / SM4（国密算法）支持

完整支持国密标准（GM/T），无需原生编译，纯 JavaScript 实现：

| 算法 | 类型 | 说明 |
|------|------|------|
| `sm2kep-sha3-sm3` | 密钥交换 | 基于 SM3 哈希的 SM2 ECDH 密钥交换 |
| `ssh-sm2` | 主机密钥 / 签名 | 基于 SM3 哈希的 SM2 签名 |
| `sm4-ctr`、`sm4-cbc` | 加密 | SM4 分组密码 |
| `hmac-sm3`、`hmac-sm3-etm@openssh.com` | MAC | 基于 SM3 哈希的 HMAC |

详见 [国密使用指南](docs/SM_GUIDE.md)。

### SSH 证书登录

通过新增的 `certificate` 连接选项，支持使用 SSH 证书进行认证：

```javascript
client.connect({
  host: '127.0.0.1',
  username: 'admin',
  privateKey: fs.readFileSync('/path/to/key'),
  certificate: fs.readFileSync('/path/to/cert'),  // SSH 证书
});
```

使用 ML-DSA-44 + Ed25519 用户证书时，按上例传入匹配的私钥和
`-cert.pub` 文件。支持 `ssh-mldsa44-ed25519-cert` 和
`ssh-mldsa44-ed25519-cert-v01@openssh.com`，也可使用已加载到 ssh-agent
的证书身份。在服务端，`parseKey(cert).verify()` 只验证用户的登录签名。
应用还需单独检查 CA 信任、证书签名、主体、有效期和使用限制。

### 增强的 Keepalive

同时支持 TCP 层（`SO_KEEPALIVE`）和 SSH 协议层的 keepalive，可靠地检测并清理失效连接。

### SFTP 上传分块

在 `client.sftp()` 回调中，将 `sftp.open()` 返回的 `Buffer` 句柄传给
`sftp.getMaxWriteLength(handle)`。返回值是该句柄单次 WRITE 可携带的数据字节上限，已计入服务器的包大小、写入限制及协议头开销。服务器未通过 `limits@openssh.com` 报告正数写入上限时返回 `undefined`。协议头和句柄占满数据包时返回 `0`。调用方也可以选择更小的分块。

### SFTP 非 UTF8 编码支持

新增 `encode` 选项，可处理非 UTF8 编码（如 GBK）的 SFTP 文件名和 Shell 输出：

```javascript
client.connect({
  // ...
  encode: 'gbk',
});
```

### 其他改进与修复

- 支持 `EXT_INFO` 消息
- 修复 zlib 抛出异常导致会话崩溃的问题
- 修复 SFTP 头部大文本导致连接中断的问题
- 即使服务器不同意也强制支持 RSA 密钥
- 无需原生编译 —— 将 `optionalDependencies` 替换为常规 `dependencies`

## electerm 相关项目

| 项目 | 说明 |
|------|------|
| [electerm](https://github.com/electerm/electerm) | 桌面应用（Linux、Mac、Windows） |
| [electerm-web](https://github.com/electerm/electerm-web) | 浏览器版本（含移动端） |
| [electerm-web-docker](https://github.com/electerm/electerm-web-docker) | electerm-web 的 Docker 镜像 |
| [electerm online](https://cloud.electerm.org) | 免费公共在线应用 |
| [electerm demo](https://demo.electerm.org) | 在线演示 |
| [electerm-locales](https://github.com/electerm/electerm-locales) | 多语言支持 |
| [electerm AI](https://ai.electerm.org) | 面向 electerm 用户的免费 AI |
| [electerm-android](https://github.com/electerm/electerm-android) | Android 应用 |

## License

MIT
