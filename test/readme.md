# How to use the iso file for testing


## Build the .qcow2 image

Create a `.img` file first (this takes a while):

```sh
sudo "$(command -v node)" Agent/src/cli.ts --format img --output vivienneos.img
```

Convert the iso to qcow2 so it can be booted as a VM:

```sh
qemu-img convert -f raw -O qcow2 vivienneos.img vivienneos.qcow2
```

## To boot the VM (without clipboard enable):

```sh
args=(
  -enable-kvm
  -machine q35
  -cpu host
  -smp 8
  -m 16G
  -bios /usr/share/ovmf/OVMF.fd
  -drive file=vivienneos.qcow2,format=qcow2,if=none,id=disk0
  -device virtio-blk-pci,drive=disk0,bootindex=0
  -device virtio-vga
  -device qemu-xhci
  -device usb-tablet
  -nic user,model=virtio-net-pci
  -display gtk
  -qmp unix:/tmp/vivienne-qmp.sock,server=on,wait=off
)

qemu-system-x86_64 "${args[@]}"
```

## Install the claude-clip

```sh
curl -fsSL https://claude.ai/install.sh | bash;
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc && source ~/.bashrc;
```

## To boot the VM with clipboard enabled

Install deps on the host machine:

```sh
sudo apt install virt-viewer qemu-system-modules-spice;
```

Boot the virtual-machine (Note, nothing will open yet):

```sh
args=(
  -enable-kvm
  -machine q35
  -cpu host
  -smp 8
  -m 16G
  -bios /usr/share/ovmf/OVMF.fd
  -drive file=vivienneos.qcow2,format=qcow2,if=virtio
  -device virtio-vga
  -device qemu-xhci
  -device usb-tablet
  -nic user,model=virtio-net-pci
  -spice port=5930,addr=127.0.0.1,disable-ticketing=on
  -display none
  -device virtio-serial-pci
  -chardev spicevmc,id=vdagent,name=vdagent
  -device virtserialport,chardev=vdagent,name=com.redhat.spice.0
  -qmp unix:/tmp/vivienne-qmp.sock,server=on,wait=off
)

qemu-system-x86_64 "${args[@]}";
```

And in another terminal:

```sh
remote-viewer spice://127.0.0.1:5930
```

Install the clipboard tools and the claude clip in the virtual machine:

```sh
sudo apt update;
sudo apt install spice-vdagent;
```


Prompt for the cli:

```md
A QEMU VM running VivienneOS is up, with its QMP socket at /tmp/vivienne-qmp.sock. Control it only through that socket: write a small helper script that uses `screendump` (format png) to see the screen and `input-send-event` to click and type (the VM has a usb-tablet, so send absolute coordinates, range 0-32767). Look at a screenshot after each action.

Test that everything in /home/admin/Projects/VivienneOS/repos/Agent/vivienneos.json actually works in the VM: boot menu entries, both accounts (their passwords are in that file), installed apps and Flatpaks, desktop look, extensions, terminal, Files add-on, firewall, sudo rights and network. Reboot the VM to try the other boot entries. Report pass or fail for each item with a screenshot, and don't change the source code without asking.
```