// Minecraft-style inventory screen (creative palette).
// Open with E: pick a block from the palette (it sticks to your cursor),
// then click a hotbar slot to put it there. Clicking a hotbar slot with an
// empty cursor selects that slot. Right-click a hotbar slot also selects it.
import { getTileDataURL } from './textures.js';
import { getBlockDef } from './blocks.js';

export class InventoryUI {
  constructor({ paletteIds, getHotbarBlocks, getSelectedSlot, onAssign, onSelectSlot }) {
    this.paletteIds = paletteIds;
    this.getHotbarBlocks = getHotbarBlocks;
    this.getSelectedSlot = getSelectedSlot;
    this.onAssign = onAssign;
    this.onSelectSlot = onSelectSlot;
    this.cursorId = null;

    this.root = document.getElementById('inventory');
    this.paletteEl = document.getElementById('inv-palette');
    this.hotbarRowEl = document.getElementById('inv-hotbar-row');
    this.cursorEl = document.getElementById('inv-cursor');

    this._buildPalette();
    document.addEventListener('mousemove', (e) => {
      if (this.cursorId && this.cursorEl) {
        this.cursorEl.style.left = `${e.clientX - 20}px`;
        this.cursorEl.style.top = `${e.clientY - 20}px`;
      }
    });
  }

  _iconImg(id) {
    const def = getBlockDef(id);
    const file = def?.tiles?.side || def?.tiles?.top;
    if (!file) return null;
    const img = document.createElement('img');
    img.src = getTileDataURL(file, 64);
    img.alt = def.name || '';
    img.draggable = false;
    return img;
  }

  _buildPalette() {
    if (!this.paletteEl) return;
    this.paletteEl.innerHTML = '';
    for (const id of this.paletteIds) {
      const def = getBlockDef(id);
      const slot = document.createElement('div');
      slot.className = 'inv-slot';
      slot.title = def?.name || String(id);
      slot.dataset.blockId = id;
      const img = this._iconImg(id);
      if (img) slot.appendChild(img);
      slot.addEventListener('click', () => {
        if (this.paletteEnabled === false) return;
        this.cursorId = this.cursorId === id ? null : id;
        this._renderCursor();
        this._markPalette();
      });
      this.paletteEl.appendChild(slot);
    }
  }

  _markPalette() {
    if (!this.paletteEl) return;
    for (const el of this.paletteEl.children) {
      el.classList.toggle('cursor-picked', Number(el.dataset.blockId) === this.cursorId);
    }
  }

  _renderCursor() {
    if (!this.cursorEl) return;
    if (!this.cursorId) {
      this.cursorEl.classList.add('hidden');
      this.cursorEl.innerHTML = '';
      return;
    }
    this.cursorEl.innerHTML = '';
    const img = this._iconImg(this.cursorId);
    if (img) this.cursorEl.appendChild(img);
    this.cursorEl.classList.remove('hidden');
  }

  renderHotbarRow() {
    if (!this.hotbarRowEl) return;
    this.hotbarRowEl.innerHTML = '';
    this.getHotbarBlocks().forEach((id, i) => {
      const slot = document.createElement('div');
      slot.className = 'inv-slot' + (i === this.getSelectedSlot() ? ' selected' : '');
      slot.title = getBlockDef(id)?.name || String(id);
      const img = this._iconImg(id);
      if (img) slot.appendChild(img);
      slot.addEventListener('click', () => {
        if (this.cursorId) this.onAssign(i, this.cursorId);
        else this.onSelectSlot(i);
      });
      slot.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.onSelectSlot(i);
      });
      this.hotbarRowEl.appendChild(slot);
    });
  }

  setPaletteEnabled(enabled) {
    this.paletteEnabled = enabled;
    if (this.paletteEl) this.paletteEl.style.display = enabled ? '' : 'none';
    const sep = this.root?.querySelector('.inv-sep');
    if (sep) sep.style.display = enabled ? '' : 'none';
    if (!enabled) {
      this.cursorId = null;
      this._renderCursor();
      this._markPalette();
    }
  }

  open() {
    if (this.root) this.root.classList.remove('hidden');
    this._markPalette();
    this.renderHotbarRow();
  }

  close() {
    if (this.root) this.root.classList.add('hidden');
    this.cursorId = null;
    this._renderCursor();
  }

  isOpen() {
    return !!this.root && !this.root.classList.contains('hidden');
  }
}
