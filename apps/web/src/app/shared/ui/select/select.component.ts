import { Component, ElementRef, HostListener, computed, inject, input, model, signal } from '@angular/core';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
}

@Component({
  selector: 'app-select',
  templateUrl: './select.component.html',
  styleUrl: './select.component.scss',
})
export class SelectComponent {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly options = input.required<SelectOption[]>();
  readonly value = model<string>('');
  readonly placeholder = input('Select...');
  readonly ariaLabel = input('');
  readonly variant = input<'default' | 'pill' | 'field'>('default');
  readonly placement = input<'down' | 'up'>('down');
  readonly menuAlign = input<'left' | 'right'>('left');
  readonly disabled = input(false);

  readonly open = signal(false);
  readonly activeIndex = signal(-1);

  readonly selectedLabel = computed(() => {
    const match = this.options().find((o) => o.value === this.value());
    return match ? match.label : this.placeholder();
  });

  readonly hasSelection = computed(() => this.options().some((o) => o.value === this.value()));

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.open()) return;
    if (!this.host.nativeElement.contains(event.target as Node)) {
      this.close();
    }
  }

  toggle(): void {
    if (this.disabled()) return;
    if (this.open()) {
      this.close();
      return;
    }
    const idx = this.options().findIndex((o) => o.value === this.value());
    this.activeIndex.set(idx >= 0 ? idx : 0);
    this.open.set(true);
  }

  close(): void {
    this.open.set(false);
    this.activeIndex.set(-1);
  }

  choose(opt: SelectOption): void {
    this.value.set(opt.value);
    this.close();
  }

  onKeyDown(event: KeyboardEvent): void {
    if (this.disabled()) return;
    const list = this.options();
    if (event.key === 'Escape') {
      this.close();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!this.open()) {
        this.toggle();
        return;
      }
      this.activeIndex.update((i) => (list.length === 0 ? -1 : (i + 1) % list.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.open()) {
        this.toggle();
        return;
      }
      this.activeIndex.update((i) => (list.length === 0 ? -1 : (i - 1 + list.length) % list.length));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (!this.open()) {
        event.preventDefault();
        this.toggle();
        return;
      }
      const picked = list[this.activeIndex()];
      if (picked) {
        event.preventDefault();
        this.choose(picked);
      }
    }
  }
}
