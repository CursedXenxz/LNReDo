const { div, p, img, button, span } = van.tags;

const seekbarEnd = () => {
  const { chapterTop, chapterHeight, chapterElement, segments } = reader;
  const chapterEnd = chapterTop + chapterHeight;
  // The ending controls follow the last chapter in the document.
  return segments[segments.length - 1].element === chapterElement
    ? Math.max(
        chapterEnd,
        (document.scrollingElement ?? document.documentElement).scrollHeight,
      )
    : chapterEnd;
};

/**
 * Registers a callback for the scrolled-through ratio, coalesced to one call
 * per frame. Every scroll-driven indicator shares this: separate `scroll`
 * listeners all re-run the same work on the same frames, and that shows up
 * directly as scrolling smoothness.
 */
const onScrollRatio = (() => {
  const callbacks = [];
  let queued = false;

  const scheduleUpdate = () => {
    if (queued) {
      return;
    }
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      // Settles which chapter is current first: the ratio is relative to it.
      continuousScroll.update();
      const end = seekbarEnd();
      const viewportBottom = window.scrollY + reader.layoutHeight;
      const ratio = Math.min(
        1,
        (viewportBottom - reader.chapterTop) / (end - reader.chapterTop),
      );
      for (const callback of callbacks) {
        callback(ratio);
      }
    });
  };

  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  window.addEventListener('reader-position-restored', scheduleUpdate);

  return callback => callbacks.push(callback);
})();

/** Where infinite scrolling stands, shown below the last loaded chapter. */
const ContinuousScrollStatus = () => {
  switch (continuousScroll.status.val) {
    case 'end':
      return div(div({ class: 'info-text' }, reader.strings.noNextChapter));
    case 'error':
      return div(
        div(
          { class: 'info-text' },
          [reader.strings.nextChapterLoadFailed, continuousScroll.errorMessage]
            .filter(Boolean)
            .join(': '),
        ),
        button(
          {
            class: 'next-button',
            onclick: e => {
              e.stopPropagation();
              continuousScroll.retry();
            },
          },
          reader.strings.retry,
        ),
      );
    default:
      return div(
        div({ class: 'info-text' }, reader.strings.loadingNextChapter),
      );
  }
};

const ChapterEnding = () => {
  return () =>
    // Subscribes to chapter swaps, which replace `reader.strings`.
    reader.chapterVersion.val >= 0 && reader.generalSettings.val.pageReader
      ? div()
      : reader.generalSettings.val.infiniteScroll
      ? ContinuousScrollStatus()
      : div(() =>
          div(
            div({ class: 'info-text' }, reader.strings.finished),
            // Reading `adjacentVersion` subscribes this binding to the adjacent
            // chapters (and the chapter's strings) being pushed in after the
            // chapter itself was rendered.
            reader.adjacentVersion.val >= 0 && reader.nextChapter
              ? button(
                  {
                    class: 'next-button',
                    onclick: e => {
                      e.stopPropagation();
                      reader.post({ type: 'next' });
                    },
                  },
                  reader.strings.nextChapter,
                )
              : div({ class: 'info-text' }, reader.strings.noNextChapter),
          ),
        );
};

const Scrollbar = () => {
  const horizontal = van.derive(
    () => !reader.generalSettings.val.verticalSeekbar,
  );
  let lock = false;
  const percentage = van.state(0);
  const update = ratio => {
    if (ratio > 1) {
      ratio = 1;
    }
    if (reader.generalSettings.val.pageReader) {
      pageReader.movePage(
        parseInt(pageReader.totalPages.val * Math.min(0.99, ratio)),
      );
      return;
    }
    percentage.val = parseInt(ratio * 100);
    if (lock) {
      window.scrollTo({
        // Kept inside the current chapter: the top of the screen crossing into
        // the previous one would make that one current.
        top: Math.max(
          reader.chapterTop,
          reader.chapterTop +
            (seekbarEnd() - reader.chapterTop) * ratio -
            reader.layoutHeight,
        ),
        behavior: 'instant',
      });
    }
  };
  onScrollRatio(
    ratio => !lock && !reader.generalSettings.val.pageReader && update(ratio),
  );
  return div(
    { id: 'ScrollBar' },
    div(
      { class: 'scrollbar-item scrollbar-text', id: 'scrollbar-percentage' },
      () =>
        reader.generalSettings.val.pageReader
          ? pageReader.page.val + 1
          : percentage.val,
    ),
    div(
      { class: 'scrollbar-item', id: 'scrollbar-slider' },
      div(
        { id: 'scrollbar-track' },
        div(
          {
            id: 'scrollbar-progress',
            style: () => {
              const percentageValue = reader.generalSettings.val.pageReader
                ? ((pageReader.page.val + 1) / pageReader.totalPages.val) * 100
                : percentage.val;
              return horizontal.val
                ? `width: ${percentageValue}%; height: 100%;`
                : `height: ${percentageValue}%; width: 100%;`;
            },
          },
          div(
            {
              id: 'scrollbar-thumb-wrapper',
              ontouchstart: () => {
                lock = true;
              },
              ontouchend: () => {
                lock = false;
              },
              ontouchmove: function (e) {
                const slider = this.parentElement.parentElement.parentElement;
                const sliderHeight = horizontal.val
                  ? slider.clientWidth
                  : slider.clientHeight;
                const sliderOffsetY = horizontal.val
                  ? slider.getBoundingClientRect().left
                  : slider.getBoundingClientRect().top;
                const ratio =
                  ((horizontal.val
                    ? e.changedTouches[0].clientX
                    : e.changedTouches[0].clientY) -
                    sliderOffsetY) /
                  sliderHeight;
                update(ratio < 0 ? 0 : ratio);
              },
            },
            div({ id: 'scrollbar-thumb' }),
          ),
        ),
      ),
    ),
    div(
      {
        class: 'scrollbar-item scrollbar-text',
        id: 'scrollbar-percentage-max',
      },
      () =>
        reader.generalSettings.val.pageReader ? pageReader.totalPages.val : 100,
    ),
  );
};

const ToolWrapper = () => {
  const horizontal = van.derive(
    () => !reader.generalSettings.val.verticalSeekbar,
  );
  return div(
    {
      id: 'ToolWrapper',
      class: () =>
        `${reader.hidden.val ? 'hidden' : ''} ${
          horizontal.val ? 'horizontal' : ''
        }`,
    },
    Scrollbar(),
  );
};

const ImageModal = ({ src, onClose }) => {
  const toolbarButton = ({ id, icon, label, onclick }) =>
    button({
      id,
      'class': 'Image-Modal-button',
      'aria-label': label,
      'title': label,
      'innerHTML': icon,
      'onclick': e => {
        e.stopPropagation();
        onclick();
      },
    });
  return div(
    {
      id: 'Image-Modal',
      class: () => (src.val ? 'show' : ''),
      onclick: e => {
        if (e.target.id !== 'Image-Modal-img') {
          e.stopPropagation();
          onClose();
        }
      },
    },
    img({
      id: 'Image-Modal-img',
      src: src,
      alt: () => (src.val ? `Cant not render image from ${src.val}` : ''),
    }),
    div(
      { id: 'Image-Modal-toolbar' },
      toolbarButton({
        id: 'Image-Modal-save',
        icon: downloadIcon,
        label: reader.strings.saveImage,
        onclick: () => reader.post({ type: 'save-image', data: src.val }),
      }),
      toolbarButton({
        id: 'Image-Modal-close',
        icon: closeIcon,
        label: reader.strings.close,
        onclick: onClose,
      }),
    ),
  );
};

const ModalWrapper = () => {
  const imgSrc = van.state('');
  const showImage = src => {
    imgSrc.val = src;
    document.documentElement.classList.add('image-modal-open');
    reader.viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=10',
    );
  };
  const hideImage = () => {
    imgSrc.val = '';
    document.documentElement.classList.remove('image-modal-open');
    reader.viewport.setAttribute(
      'content',
      'width=device-width, initial-scale=1.0, maximum-scale=1.0',
    );
  };

  document.addEventListener('contextmenu', e => {
    if (e.target instanceof HTMLImageElement) {
      if (!imgSrc.val) {
        showImage(e.target.src);
      } else {
        hideImage();
      }
    }
  });
  document.addEventListener('ln:chapter-change', () => {
    if (imgSrc.val) {
      hideImage();
    }
  });
  return div(ImageModal({ src: imgSrc, onClose: hideImage }));
};

const Footer = () => {
  const percentage = van.state(0);
  const time = van.state(
    new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }),
  );
  onScrollRatio(ratio => {
    percentage.val = parseInt(ratio * 100);
  });
  setInterval(() => {
    if (!reader.generalSettings.val.showBatteryAndTime) {
      return;
    }
    time.val = new Date().toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }, 10000);
  const wrapper = div(
    {
      id: 'reader-footer-wrapper',
      class: () =>
        reader.generalSettings.val.showBatteryAndTime ||
        reader.generalSettings.val.showScrollPercentage
          ? ''
          : 'd-none',
    },
    div(
      { id: 'reader-footer' },

      div(
        {
          id: 'reader-battery',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showBatteryAndTime ? '' : 'hidden'
            }`,
        },
        () => Math.ceil(reader.batteryLevel.val * 100) + '%',
      ),
      div(
        {
          id: 'reader-percentage',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showScrollPercentage ? '' : 'hidden'
            }`,
        },
        () =>
          reader.generalSettings.val.pageReader
            ? `${pageReader.page.val + 1}/${pageReader.totalPages.val}`
            : percentage.val + '%',
      ),
      div(
        {
          id: 'reader-time',
          class: () =>
            `reader-footer-item ${
              reader.generalSettings.val.showBatteryAndTime ? '' : 'hidden'
            }`,
        },
        time,
      ),
    ),
  );
  const footerObserver = new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      '--pageReader-footerHeight',
      `${wrapper.offsetHeight}px`,
    );
  });
  footerObserver.observe(wrapper);
  requestAnimationFrame(() => {
    document.documentElement.style.setProperty(
      '--pageReader-footerHeight',
      `${wrapper.offsetHeight}px`,
    );
  });
  return wrapper;
};

const TTSController = () => {
  let controllerElement = null;
  const collapsed = van.state(true);
  let collapseButtonElement = null;
  // The panel is docked, not draggable: core.js asks this before treating
  // a page tap as tap-to-read.
  window.ttsPanelOpen = () => !collapsed.val;

  const setCollapsed = value => {
    collapsed.val = value;
    controllerElement ??= document.getElementById('TTS-Controller');
    collapseButtonElement ??= controllerElement.querySelector(
      '.tts-collapse-toggle',
    );
    collapseButtonElement.setAttribute(
      'aria-label',
      collapsed.val
        ? 'Expand text-to-speech controls'
        : 'Minimize text-to-speech controls',
    );
    collapseButtonElement.innerHTML = collapsed.val
      ? chevronUpIcon
      : chevronDownIcon;
  };

  const toggleCollapsed = e => {
    e.stopPropagation();
    setCollapsed(!collapsed.val);
  };

  const runCommand = command => e => {
    e.stopPropagation();
    if (reader.generalSettings.val.TTSEnable) {
      command();
    }
  };

  collapseButtonElement = button({
    type: 'button',
    class: 'tts-collapse-toggle',
    'aria-label': 'Expand text-to-speech controls',
    innerHTML: chevronUpIcon,
    onclick: toggleCollapsed,
  });

  const engineLabel = () =>
    reader.readerSettings.val.tts?.engine?.label ??
    reader.readerSettings.val.tts?.voice?.label ??
    reader.readerSettings.val.tts?.voice?.name ??
    'Device';

  const headerElement = div(
    {
      class: 'tts-header',
    },
    span({
      id: 'TTS-StatusDot',
      class: 'tts-status-dot stopped',
      'aria-hidden': 'true',
    }),
    span({ id: 'TTS-StatusText', class: 'tts-status-text' }, 'Stopped'),
    span({ id: 'TTS-Progress', 'aria-hidden': 'true' }),
    span({ id: 'TTS-TimerStatus', 'aria-hidden': 'true' }),
    button({
      id: 'TTS-SleepTimer',
      type: 'button',
      class: 'tts-header-button tts-sleep-timer',
      'aria-label': 'Set sleep timer',
      innerHTML: sleepTimerIcon,
      onclick: runCommand(() => reader.post({ type: 'tts-sleep-timer' })),
    }),
    span({ id: 'TTS-EnginePill', class: 'tts-engine-pill' }, engineLabel),
  );

  const controlsElement = div(
    { class: 'tts-controls' },
    button({
      type: 'button',
      class: 'tts-control-button',
      'aria-label': 'Previous paragraph',
      innerHTML: previousParagraphIcon,
      onclick: runCommand(() => tts.previous()),
    }),
    button({
      id: 'TTS-PlayPause',
      type: 'button',
      class: 'tts-control-button tts-play-pause',
      'aria-label': 'Play text-to-speech',
      innerHTML: resumeIcon,
      onclick: runCommand(() => {
        if (tts.reading) {
          tts.pause();
        } else if (tts.started) {
          tts.resume();
        } else {
          tts.start();
        }
      }),
    }),
    button({
      type: 'button',
      class: 'tts-control-button tts-stop',
      'aria-label': 'Stop text-to-speech',
      innerHTML: stopIcon,
      onclick: runCommand(() => tts.stop()),
    }),
    button({
      type: 'button',
      class: 'tts-control-button',
      'aria-label': 'Next paragraph',
      innerHTML: nextParagraphIcon,
      onclick: runCommand(() => tts.next()),
    }),
    button({
      type: 'button',
      class: 'tts-control-button',
      'aria-label': 'Text-to-speech settings',
      innerHTML: settingsIcon,
      onclick: e => {
        e.stopPropagation();
        reader.post({ type: 'tts-settings' });
      },
    }),
  );

  return div(
    {
      id: 'TTS-Controller',
      class: () =>
        [
          reader.generalSettings.val.TTSEnable ? '' : 'hidden',
          collapsed.val ? 'collapsed' : '',
        ]
          .filter(Boolean)
          .join(' '),
      style: () =>
        reader.generalSettings.val.TTSEnable
          ? 'pointer-events: auto;'
          : 'pointer-events: none; display: none !important; opacity: 0; transition: none;',
      onclick: e => e.stopPropagation(),
    },
    headerElement,
    controlsElement,
    collapseButtonElement,
  );
};

const ReaderUI = () => {
  return div(
    ToolWrapper(),
    TTSController(),
    ModalWrapper(),
    Footer(),
    ChapterEnding(),
  );
};

van.add(document.getElementById('reader-ui'), ReaderUI());
