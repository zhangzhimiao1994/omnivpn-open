#!/bin/sh
# OpenWrt 23.05 / 24.10 fw4 (nftables) 透明代理分流脚本（OmniVPN 软路由旁路由模式）
set -eu

TPROXY_PORT="${TPROXY_PORT:-7893}"
FWMARK="${FWMARK:-0x1}"
TABLE_ID="${TABLE_ID:-100}"

ip rule del fwmark "$FWMARK" table "$TABLE_ID" 2>/dev/null || true
ip route del local 0.0.0.0/0 dev lo table "$TABLE_ID" 2>/dev/null || true
ip rule add fwmark "$FWMARK" table "$TABLE_ID"
ip route add local 0.0.0.0/0 dev lo table "$TABLE_ID"

nft delete table inet omnivpn 2>/dev/null || true
nft -f - <<EOF
table inet omnivpn {
  set reserved_ip {
    type ipv4_addr
    flags interval
    elements = { 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4, 240.0.0.0/4 }
  }
  chain prerouting {
    type filter hook prerouting priority mangle; policy accept;
    ip daddr @reserved_ip return
    meta l4proto { tcp, udp } tproxy ip to 127.0.0.1:${TPROXY_PORT} meta mark set ${FWMARK}
  }
}
EOF
echo "[OmniVPN] OpenWrt fw4 nftables 透明代理规则已生效 (TPROXY_PORT=${TPROXY_PORT})"
