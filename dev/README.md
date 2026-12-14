# Run VivienneOS with Docker

Use Docker Compose v2 with Linux containers and amd64 emulation on ARM.
Allow 25 GiB for the build plus Docker images and a 28 GiB sparse disk.

The build requires a privileged Docker container to create and partition
the disk image.

```sh
cd dev
docker compose up --build
```

Open the [local console](http://127.0.0.1:6080/). The console has no
password. Booting under QEMU can take several minutes.

Shut down in GNOME, then run `docker compose down`. The next
`docker compose up` reuses the disk, even with `--build`.
**`docker compose down -v` deletes the disk and cached ISO.**
