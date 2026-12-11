#!/bin/sh
# Rebuild the bundled public-domain OpenSSH 10.6p2 implementation on Ubuntu
# 24.04 with clang-18, lld-18 and wasi-libc. End users need only Node.js.
set -eu
root=$(CDPATH='' cd "$(dirname "$0")/.." && pwd)
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
cd "$build"
rev=d449e662b6b8b8cb20e852d8084c269af1c5e8f1
curl -fsSLO "https://raw.githubusercontent.com/openssh/openssh-portable/$rev/sntrup761.c"
echo '61560b7d7f0a6749090ebe807321baab5bfe7d69a861ff28e65b1b459b6549b0  sntrup761.c' | sha256sum -c -

printf '#include <stdint.h>\n' > includes.h
cat > crypto_api.h <<'EOF'
#include <stddef.h>
typedef int8_t crypto_int8;
typedef uint8_t crypto_uint8;
typedef int16_t crypto_int16;
typedef uint16_t crypto_uint16;
typedef int32_t crypto_int32;
typedef uint32_t crypto_uint32;
typedef int64_t crypto_int64;
typedef uint64_t crypto_uint64;
volatile crypto_int16 crypto_int16_optblocker;
volatile crypto_int32 crypto_int32_optblocker;
volatile crypto_int64 crypto_int64_optblocker;

#define crypto_kem_sntrup761_PUBLICKEYBYTES 1158
#define crypto_kem_sntrup761_CIPHERTEXTBYTES 1039
// Scratch space for public key, secret key, ciphertext and shared secret.
unsigned char workspace[1158 + 1763 + 1039 + 32];
void randombytes(void *, size_t);
void crypto_hash_sha512(unsigned char *, const unsigned char *, size_t);
EOF
printf 'randombytes\ncrypto_hash_sha512\n' > imports
clang-18 --target=wasm32-wasi --sysroot=/usr -fuse-ld=/usr/bin/wasm-ld-18 \
  -DUSE_SNTRUP761X25519 -O2 -fwrapv -nostartfiles -nodefaultlibs sntrup761.c \
  -Wl,--no-entry,--strip-all,--allow-undefined-file=imports \
  -Wl,--export=workspace,--export=crypto_kem_sntrup761_keypair \
  -Wl,--export=crypto_kem_sntrup761_enc,--export=crypto_kem_sntrup761_dec \
  -lc -o "$root/lib/protocol/sntrup761.wasm"
