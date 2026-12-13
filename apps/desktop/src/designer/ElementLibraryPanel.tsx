import { App as AntdApp, Drawer, Empty, Flex, Segmented, Space, Tabs, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

import type { WorkflowDraft } from './model';

import { fetchOrgElements, loadCloudSession, saveOrgElement } from '../cloud/cloudClient';

import { UiButton, UiInput, UiTextArea } from '../ui/antd';
import { BrowserElementPicker, type PickedElement } from './BrowserElementPicker';
import { DesktopControlPicker } from './DesktopControlPicker';
import { MobileElementPicker } from './MobileElementPicker';
import { ElementImageCapture } from './ElementImageCapture';
import {
  createElement,
  deleteElement,
  loadElements,
  saveElements,
  strategyLabel,
  updateElement,
  ELEMENTS_CHANGED_EVENT,
  type ElementKind,
  type ElementRecord,
} from './elementLibrary';
import {
  buildElementPackage,
  mergeElements,
  mergeSharedElements,
  parseElementPackage,
} from './elementPackage';
import { t } from '../i18n';

interface ElementLibraryPanelProps {
  open: boolean;
  onClose: () => void;
  draft?: WorkflowDraft;
}

export function ElementLibraryPanel({ open, onClose, draft }: ElementLibraryPanelProps) {
  const { message } = AntdApp.useApp();
  const [elements, setElements] = useState<ElementRecord[]>(() => loadElements());
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ElementKind>('web');
  const [strategies, setStrategies] = useState('');
  const [images, setImages] = useState<Array<{ dataUrl: string; width?: number; height?: number }>>(
    [],
  );
  const [description, setDescription] = useState('');
  const [screenshot, setScreenshot] = useState<string | undefined>(undefined);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [tab, setTab] = useState<'saved' | 'form'>('saved');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | ElementKind>('all');
  const [cloudBusy, setCloudBusy] = useState(false);

  const browserUrl = useMemo(() => {
    const step = [...(draft?.steps ?? [])]
      .reverse()
      .find((item) => item.actionId === 'browser-open');
    const url = String(step?.answers?.url ?? '').trim();
    return /^https?:\/\//i.test(url) ? url : '';
  }, [draft?.steps]);
  const mobileDevice = useMemo(() => {
    const step = [...(draft?.steps ?? [])]
      .reverse()
      .find((item) => String(item.answers?.device ?? '').trim());
    return String(step?.answers?.device ?? '').trim();
  }, [draft?.steps]);
  const mobileApp = useMemo(() => {
    const step = [...(draft?.steps ?? [])]
      .reverse()
      .find((item) => item.actionId === 'mobile-launch');
    return String(step?.answers?.packageName ?? '').trim();
  }, [draft?.steps]);

  useEffect(() => {
    const reload = (): void => setElements(loadElements());
    window.addEventListener(ELEMENTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(ELEMENTS_CHANGED_EVENT, reload);
  }, []);

  function resetForm(): void {
    setName('');
    setStrategies('');
    setImages([]);
    setDescription('');
    setScreenshot(undefined);
    setEditingId(null);
  }

  function save(): void {
    const strategyList = [
      ...strategies
        .split(/\r?\n|\|\|/)
        .map((item) => item.trim())
        .filter(Boolean),
      ...images.map((image) => `image=${image.dataUrl}`),
    ];
    if (!name.trim() || strategyList.length === 0) {
      message.warning(t('ui.designer.elementLibraryPanel.pleaseFillInTheElementNameAndAt'));
      return;
    }
    if (editingId) {
      updateElement(editingId, {
        name,
        kind,
        description,
        strategies: strategyList,
        screenshot: screenshot ?? '',
      });
      message.success(t('ui.designer.elementLibraryPanel.updatedElement', { value: name.trim() }));
    } else {
      createElement({
        name,
        kind,
        strategies: strategyList,
        description,
        ...(screenshot ? { screenshot } : {}),
      });
      message.success(t('ui.designer.elementLibraryPanel.addedToElementLibrary'));
    }
    resetForm();
    setTab('saved');
  }

  function edit(element: ElementRecord): void {
    setTab('form');
    const imageStrategies = element.strategies.filter((strategy) => strategy.startsWith('image='));
    setEditingId(element.id);
    setName(element.name);
    setKind(element.kind);
    setDescription(element.description ?? '');
    setStrategies(
      element.strategies.filter((strategy) => !strategy.startsWith('image=')).join('\n'),
    );
    setImages(imageStrategies.map((strategy) => ({ dataUrl: strategy.slice('image='.length) })));
    setScreenshot(element.screenshot);
  }

  function duplicate(element: ElementRecord): void {
    createElement({
      name: t('ui.designer.elementLibraryPanel.copy', { name: element.name }),
      kind: element.kind,
      description: element.description,
      strategies: [...element.strategies],
      ...(element.screenshot ? { screenshot: element.screenshot } : {}),
    });
    message.success(t('ui.designer.elementLibraryPanel.elementCopied', { name: element.name }));
  }

  function remove(element: ElementRecord): void {
    deleteElement(element.id);
    if (editingId === element.id) {
      resetForm();
    }
    message.success(t('ui.designer.elementLibraryPanel.elementDeleted', { name: element.name }));
  }

  function capture(details: PickedElement): void {
    setKind('web');
    const captured =
      details.strategies && details.strategies.length > 0
        ? details.strategies
        : details.selector
          ? [details.selector]
          : [];
    if (captured.length > 0) {
      setStrategies(captured.join('\n'));
    }
    setScreenshot(details.screenshot);
    if (!name.trim() && details.text) {
      setName(details.text.slice(0, 40));
    }
  }

  async function exportElements(): Promise<void> {
    if (elements.length === 0) {
      message.info(t('ui.designer.elementLibraryPanel.theElementLibraryIsStillEmptyWithNo'));
      return;
    }
    try {
      const file = await invoke<string | null>('save_json_file', {
        defaultName: 'dingbantongshi-elements.dingbantongshi.json',
        text: JSON.stringify(buildElementPackage(elements), null, 2),
        title: t('ui.designer.elementLibraryPanel.exportDingBanTongShiElementLibrary'),
      });
      if (file) {
        message.success(
          t('ui.designer.elementLibraryPanel.elementLibraryExportedTo', { file: file }),
        );
      }
    } catch (cause) {
      message.error(
        t('ui.designer.elementLibraryPanel.failedToExportElementLibrary', { value: String(cause) }),
      );
    }
  }

  async function uploadElements(): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      message.warning(t('ui.designer.elementLibraryPanel.ifYouDoNotHaveAnActivatedCloud'));
      return;
    }
    if (elements.length === 0) {
      message.info(t('ui.designer.elementLibraryPanel.theElementLibraryIsStillEmptyWithNo2'));
      return;
    }
    setCloudBusy(true);
    try {
      for (const element of elements) {
        await saveOrgElement(session, element);
      }
      message.success(
        t('ui.designer.elementLibraryPanel.uploadedElementsToTheCloud', {
          length: elements.length,
        }),
      );
    } catch (cause) {
      message.error(
        t('ui.designer.elementLibraryPanel.failedToUploadElementsToTheCloud', {
          value: String(cause),
        }),
      );
    } finally {
      setCloudBusy(false);
    }
  }

  async function pullElements(): Promise<void> {
    const session = loadCloudSession();
    if (!session) {
      message.warning(t('ui.designer.elementLibraryPanel.ifYouDoNotHaveAnActivatedCloud'));
      return;
    }
    setCloudBusy(true);
    try {
      const remote = await fetchOrgElements(session);
      const result = mergeSharedElements(elements, remote);
      saveElements(result.elements);
      setElements(result.elements);
      message.success(
        t('ui.designer.elementLibraryPanel.fetchedElementsFromTheCloudAddedUpdated', {
          added: result.added,
          updated: result.updated,
        }),
      );
    } catch (cause) {
      message.error(
        t('ui.designer.elementLibraryPanel.failedToFetchElementsFromTheCloud', {
          value: String(cause),
        }),
      );
    } finally {
      setCloudBusy(false);
    }
  }

  async function importElements(): Promise<void> {
    try {
      const file = await invoke<{ path: string; text: string } | null>('open_json_file', {
        title: t('ui.designer.elementLibraryPanel.importDingBanTongShiElementLibrary'),
      });
      if (!file) {
        return;
      }
      const imported = parseElementPackage(file.text);
      const result = mergeElements(elements, imported);
      saveElements(result.elements);
      setElements(result.elements);
      message.success(
        t('ui.designer.elementLibraryPanel.importedElements', {
          added: result.added,
          value:
            result.skipped > 0
              ? t('ui.designer.elementLibraryPanel.skippedDuplicates', { skipped: result.skipped })
              : '',
        }),
      );
    } catch (cause) {
      message.error(
        t('ui.designer.elementLibraryPanel.failedToImportElementLibrary', { value: String(cause) }),
      );
    }
  }

  const query = search.trim().toLowerCase();
  const visible = elements.filter((element) => {
    if (kindFilter !== 'all' && element.kind !== kindFilter) {
      return false;
    }
    if (!query) {
      return true;
    }
    return `${element.name} ${element.description ?? ''} ${element.strategies.join(' ')}`
      .toLowerCase()
      .includes(query);
  });

  return (
    <Drawer
      open={open}
      width={580}
      title={t('ui.designer.elementLibraryPanel.elementLibrary')}
      onClose={onClose}
      afterOpenChange={(visibleNow) => {
        if (!visibleNow) {
          resetForm();
          setSearch('');
          setKindFilter('all');
        }
      }}
      destroyOnHidden
      className="element-library-drawer"
    >
      <Tabs
        className="element-library-tabs"
        activeKey={tab}
        onChange={(key) => setTab(key as 'saved' | 'form')}
        items={[
          {
            key: 'saved',
            label: `${t('ui.designer.elementLibraryPanel.savedElement')} (${elements.length})`,
          },
          {
            key: 'form',
            label: editingId
              ? t('ui.designer.elementLibraryPanel.editElement')
              : t('ui.designer.elementLibraryPanel.addElement'),
          },
        ]}
      />

      {tab === 'form' ? (
        <div className="element-library-form">
          <Typography.Paragraph type="secondary" className="hint">
            {t('ui.designer.elementLibraryPanel.strategyHint')}
          </Typography.Paragraph>
          <Space direction="vertical" style={{ width: '100%' }} size={8}>
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.elementName')}
            </Typography.Text>
            <UiInput
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('ui.designer.elementLibraryPanel.elementNameForExampleLoginButton')}
              aria-label={t('ui.designer.elementLibraryPanel.elementName')}
            />
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.elementType')}
            </Typography.Text>
            <Segmented
              block
              value={kind}
              onChange={(value) => setKind(value as ElementKind)}
              options={[
                { value: 'web', label: t('ui.designer.elementLibraryPanel.webElements') },
                { value: 'desktop', label: t('ui.designer.elementLibraryPanel.desktopControls') },
                { value: 'mobile', label: t('ui.designer.elementLibraryPanel.mobileElements') },
              ]}
            />
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.elementSource')}
            </Typography.Text>
            {kind === 'web' ? (
              <BrowserElementPicker
                url={browserUrl}
                target={strategies}
                onPick={(targetValue, details) => {
                  capture(details);
                  message.success(
                    t('ui.designer.elementLibraryPanel.collectedLocatorStrategies', {
                      value: details.strategies?.length ?? 1,
                    }),
                  );
                  if (!targetValue.trim()) {
                    message.warning(
                      t(
                        'ui.designer.elementLibraryPanel.noAvailablePositioningStrategyWasObtained',
                      ),
                    );
                  }
                }}
              />
            ) : null}
            {kind === 'desktop' ? (
              <DesktopControlPicker
                onPick={(windowTitle, targetValue, capturedScreenshot) => {
                  setKind('desktop');
                  setStrategies(targetValue);
                  setScreenshot(capturedScreenshot);
                  if (!name.trim()) {
                    setName(
                      windowTitle
                        ? t('ui.designer.elementLibraryPanel.control', { windowTitle: windowTitle })
                        : targetValue.slice(0, 40),
                    );
                  }
                  message.success(
                    t('ui.designer.elementLibraryPanel.desktopControlsHaveBeenCollected'),
                  );
                }}
              />
            ) : null}
            {kind === 'mobile' ? (
              <MobileElementPicker
                defaultDevice={mobileDevice}
                defaultApp={mobileApp}
                onPick={(collected, capturedScreenshot) => {
                  setKind('mobile');
                  setStrategies(collected);
                  if (capturedScreenshot) {
                    setScreenshot(capturedScreenshot);
                  }
                  if (!name.trim()) {
                    setName(collected.slice(0, 40));
                  }
                  message.success(t('ui.designer.elementLibraryPanel.mobileElementCollected'));
                }}
              />
            ) : null}
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.positioningStrategy')}
            </Typography.Text>
            <UiTextArea
              value={strategies}
              onChange={(event) => setStrategies(event.target.value)}
              rows={5}
              placeholder={t(
                'ui.designer.elementLibraryPanel.oneStrategyPerLineFallbacksInOrderCss',
              )}
              aria-label={t('ui.designer.elementLibraryPanel.positioningStrategy')}
            />
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.imageFallback')}
            </Typography.Text>
            <ElementImageCapture
              onCapture={(dataUrl, width, height) => {
                setImages((current) => [...current, { dataUrl, width, height }]);
                message.success(
                  t('ui.designer.elementLibraryPanel.addedImageFallbackStrategy', {
                    width: width,
                    height: height,
                  }),
                );
              }}
            />
            {images.length > 0 ? (
              <Flex gap={8} wrap>
                {images.map((image, index) => (
                  <Flex
                    key={`image-${index}`}
                    align="center"
                    gap={6}
                    className="element-image-chip"
                  >
                    <img
                      src={image.dataUrl}
                      alt={t('ui.designer.elementLibraryPanel.imageStrategy', { value: index + 1 })}
                    />
                    <Typography.Text type="secondary">
                      {image.width && image.height
                        ? `${image.width}×${image.height}`
                        : t('ui.designer.elementLibraryPanel.image')}
                    </Typography.Text>
                    <UiButton
                      type="button"
                      size="small"
                      className="danger"
                      onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                    >
                      {t('ui.designer.elementLibraryPanel.remove')}
                    </UiButton>
                  </Flex>
                ))}
              </Flex>
            ) : null}
            {screenshot ? (
              <Flex align="center" gap={8} className="element-image-chip">
                <img src={screenshot} alt={t('ui.designer.elementLibraryPanel.elementThumbnail')} />
                <Typography.Text type="secondary">
                  {t('ui.designer.elementLibraryPanel.elementThumbnail')}
                </Typography.Text>
                <UiButton
                  type="button"
                  size="small"
                  className="danger"
                  onClick={() => setScreenshot(undefined)}
                >
                  {t('ui.designer.elementLibraryPanel.removeThumbnail')}
                </UiButton>
              </Flex>
            ) : null}
            <Typography.Text className="element-form-label">
              {t('ui.designer.elementLibraryPanel.elementDescription')}
            </Typography.Text>
            <UiInput
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('ui.designer.elementLibraryPanel.descriptionOptional')}
              aria-label={t('ui.designer.elementLibraryPanel.elementDescription')}
            />
            <div className="element-form-actions">
              <UiButton type="button" className="primary" onClick={save}>
                {editingId
                  ? t('ui.designer.elementLibraryPanel.saveChanges')
                  : t('ui.designer.elementLibraryPanel.saveElement')}
              </UiButton>
              <UiButton
                type="button"
                className="secondary"
                onClick={() => {
                  resetForm();
                  setTab('saved');
                }}
              >
                {editingId ? t('ui.designer.elementLibraryPanel.cancelEdit') : t('common.cancel')}
              </UiButton>
            </div>
          </Space>
        </div>
      ) : null}

      {tab === 'saved' ? (
        <div className="element-library-list">
          <div className="element-library-actions">
            <UiButton
              type="button"
              className="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                resetForm();
                setTab('form');
              }}
            >
              {t('ui.designer.elementLibraryPanel.addElement')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              disabled={cloudBusy}
              onClick={() => void uploadElements()}
            >
              {cloudBusy
                ? t('ui.designer.elementLibraryPanel.syncing')
                : t('ui.designer.elementLibraryPanel.uploadToCloud')}
            </UiButton>
            <UiButton
              type="button"
              className="secondary"
              disabled={cloudBusy}
              onClick={() => void pullElements()}
            >
              {t('ui.designer.elementLibraryPanel.pullFromTheCloud')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={() => void importElements()}>
              {t('ui.designer.elementLibraryPanel.importElement')}
            </UiButton>
            <UiButton type="button" className="secondary" onClick={() => void exportElements()}>
              {t('ui.designer.elementLibraryPanel.exportElement')}
            </UiButton>
          </div>
          <Flex className="element-library-filter" align="center" gap={8}>
            <UiInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t(
                'ui.designer.elementLibraryPanel.searchNameDescriptionOrLocatorStrategy',
              )}
              aria-label={t('ui.designer.elementLibraryPanel.searchElements')}
              allowClear
            />
            <Segmented
              value={kindFilter}
              onChange={(value) => setKindFilter(value as 'all' | ElementKind)}
              options={[
                { value: 'all', label: t('ui.designer.elementLibraryPanel.all') },
                { value: 'web', label: t('ui.designer.elementLibraryPanel.webPage') },
                { value: 'desktop', label: t('ui.designer.elementLibraryPanel.desktop') },
                { value: 'mobile', label: t('ui.designer.elementLibraryPanel.mobile') },
              ]}
            />
          </Flex>
          {visible.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={
                elements.length === 0
                  ? t('ui.designer.elementLibraryPanel.thereAreNoElementsSavedYet')
                  : t('ui.designer.elementLibraryPanel.noMatchingElements')
              }
            />
          ) : (
            <div className="element-cards">
              {visible.map((element) => (
                <div key={element.id} className="element-card">
                  {element.screenshot ? (
                    <img
                      className="element-library-thumb"
                      src={element.screenshot}
                      alt={element.name}
                    />
                  ) : (
                    <span className="element-library-icon">
                      {element.kind === 'web' ? '🌐' : element.kind === 'mobile' ? '📱' : '🪟'}
                    </span>
                  )}
                  <div className="element-card-body">
                    <div className="element-card-head">
                      <div className="element-card-title">
                        <Typography.Text
                          strong
                          ellipsis={{ tooltip: element.name }}
                          className="element-card-name"
                        >
                          {element.name}
                        </Typography.Text>
                        <Tag
                          color={
                            element.kind === 'web'
                              ? 'blue'
                              : element.kind === 'mobile'
                                ? 'green'
                                : 'purple'
                          }
                        >
                          {element.kind === 'web'
                            ? t('ui.designer.elementLibraryPanel.webPage')
                            : element.kind === 'mobile'
                              ? t('ui.designer.elementLibraryPanel.mobile')
                              : t('ui.designer.elementLibraryPanel.desktop')}
                        </Tag>
                        {editingId === element.id ? (
                          <Tag color="orange">
                            {t('ui.designer.elementLibraryPanel.beingEdited')}
                          </Tag>
                        ) : null}
                      </div>
                      <Space size={4} className="element-card-actions">
                        <UiButton
                          type="button"
                          size="small"
                          className="secondary"
                          onClick={() => edit(element)}
                        >
                          {t('ui.designer.elementLibraryPanel.edit')}
                        </UiButton>
                        <UiButton
                          type="button"
                          size="small"
                          className="secondary"
                          onClick={() => duplicate(element)}
                        >
                          {t('ui.designer.elementLibraryPanel.copy2')}
                        </UiButton>
                        <UiButton
                          type="button"
                          size="small"
                          className="danger"
                          onClick={() => remove(element)}
                        >
                          {t('ui.designer.elementLibraryPanel.delete')}
                        </UiButton>
                      </Space>
                    </div>
                    {element.description ? (
                      <Typography.Text type="secondary" className="element-card-description">
                        {element.description}
                      </Typography.Text>
                    ) : null}
                    <Space wrap className="element-card-strategies">
                      {element.strategies.map((strategy, index) => (
                        <Tag key={`${element.id}-${index}`} title={strategy}>
                          {strategyLabel(strategy)}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </Drawer>
  );
}
