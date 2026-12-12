# VivienneOS: "Open in Terminal" (Ptyxis) and "New Empty File" in the Files right-click menu.
import os
import subprocess
from gi.repository import GObject, Nautilus


class VivienneOSMenu(GObject.GObject, Nautilus.MenuProvider):
    def _open(self, menu, folder):
        subprocess.Popen(['ptyxis', '--new-window', '--working-directory=' + folder])

    def _new_file(self, menu, folder):
        name, n = 'New File', 2
        while os.path.exists(os.path.join(folder, name)):
            name, n = 'New File %d' % n, n + 1
        open(os.path.join(folder, name), 'x').close()

    def _ptyxis_item(self, name, path):
        item = Nautilus.MenuItem(name=name, label='Open in Terminal', icon='vivienneos-terminal')
        item.connect('activate', self._open, path)
        return item

    def get_file_items(self, files):          # right-click on a folder
        if len(files) != 1 or not files[0].is_directory():
            return []
        path = files[0].get_location().get_path()   # None for network locations
        return [self._ptyxis_item('VivienneOS::PtyxisFolder', path)] if path else []

    def get_background_items(self, folder):   # right-click on empty space
        path = folder.get_location().get_path()
        if not path:
            return []
        new = Nautilus.MenuItem(name='VivienneOS::NewFile', label='New Empty File', icon='document-new')
        new.connect('activate', self._new_file, path)
        return [self._ptyxis_item('VivienneOS::PtyxisHere', path), new]
