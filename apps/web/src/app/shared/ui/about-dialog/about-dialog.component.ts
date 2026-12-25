import { Component, EventEmitter, HostListener, Output, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

export const APP_VERSION = '1.0.0';
const PDF_URL = '/assets/manual/Quillion-User-Manual.pdf';

interface QuillionDesktopBridge {
  openLocalManual?: (kind: 'pdf' | 'docx') => Promise<boolean>;
}

@Component({
  selector: 'app-about-dialog',
  templateUrl: './about-dialog.component.html',
  styleUrl: './about-dialog.component.scss',
})
export class AboutDialogComponent {
  private readonly sanitizer = inject(DomSanitizer);

  @Output() closed = new EventEmitter<void>();

  readonly version = APP_VERSION;
  readonly pdfUrl = PDF_URL;
  readonly viewingPdf = signal(false);
  readonly safePdfUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(`${PDF_URL}#view=FitH`);
  readonly hasLocalDesktopManual = Boolean(
    (globalThis as { quillionDesktop?: QuillionDesktopBridge }).quillionDesktop?.openLocalManual,
  );

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.viewingPdf()) {
      this.viewingPdf.set(false);
    } else {
      this.closed.emit();
    }
  }

  openInlinePdf(): void {
    this.viewingPdf.set(true);
  }

  backToAbout(): void {
    this.viewingPdf.set(false);
  }

  async openInViewer(): Promise<void> {
    const bridge = (globalThis as { quillionDesktop?: QuillionDesktopBridge }).quillionDesktop;
    if (bridge?.openLocalManual) {
      const opened = await bridge.openLocalManual('pdf');
      if (opened) return;
    }
    window.open(this.pdfUrl, '_blank', 'noopener,noreferrer');
  }

  close(): void {
    this.closed.emit();
  }
}
