#!/bin/sh
set -eu

cp /usr/share/OVMF/OVMF_VARS_4M.fd /tmp/vars.fd
websockify --web /usr/share/novnc 6080 127.0.0.1:5900 &

qemu-system-x86_64 \
    -machine q35 -accel tcg,tb-size=1536 -cpu max -smp 4 -m 4096 \
    -drive if=pflash,format=raw,readonly=on,file=/usr/share/OVMF/OVMF_CODE_4M.fd \
    -drive if=pflash,format=raw,file=/tmp/vars.fd \
    -drive file=/disk/vivienneos.img,format=raw,if=virtio \
    -device qemu-xhci -device usb-tablet -vga virtio \
    -nic user,model=virtio-net-pci -display none -vnc 127.0.0.1:0 \
    -monitor unix:/tmp/monitor,server=on,wait=off &
vm=$!

trap '
    trap - TERM INT
    echo system_powerdown | socat - UNIX-CONNECT:/tmp/monitor || true
    wait "$vm"
    exit 0
' TERM INT
wait "$vm"
