import { useCallback, useEffect, useState } from 'react';
import { usePlatform } from '../context/PlatformContext';
import SearchableSelect from './SearchableSelect';
import UploadLimitHint from './UploadLimitHint';
import ImageUploadTile from './ImageUploadTile';

const DEFAULT_CAT_PHOTO =
  'https://images.unsplash.com/photo-1542838132-92c53300491e?w=160&auto=format&fit=crop&q=80';

const inputCls =
  'w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-800 bg-white';

/**
 * Full Category Master (create / edit / drag-reorder / on-off / delete).
 * Lives inside Admin Panel.
 */
export default function AdminCategoryMaster({ onNotify, askConfirm }) {
  const {
    categoryTree,
    mainCategories,
    subcategoriesOf,
    addCategory,
    editCategory,
    toggleCategoryActive,
    reorderCategoryList,
    removeCategory
  } = usePlatform();

  const notify = onNotify || (() => {});

  const [catFormMode, setCatFormMode] = useState('main');
  const [catView, setCatView] = useState('form');
  const [catParentId, setCatParentId] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [expandedMainId, setExpandedMainId] = useState('');
  const [editingCategory, setEditingCategory] = useState(null);
  const [catDraft, setCatDraft] = useState({
    name: '',
    nameHi: '',
    iconEmoji: '🛒',
    photoUrl: '',
    requiresLicence: false
  });
  const [mainList, setMainList] = useState([]);
  const [dragMainId, setDragMainId] = useState('');
  const [dragSub, setDragSub] = useState(null);
  const [reordering, setReordering] = useState(false);

  useEffect(() => {
    const tree = categoryTree.length
      ? categoryTree
      : mainCategories.map((m) => ({
          ...m,
          subcategories: subcategoriesOf(m._id)
        }));
    setMainList(
      [...tree]
        .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
        .map((m) => ({
          ...m,
          subcategories: [...(m.subcategories || [])].sort(
            (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
          )
        }))
    );
  }, [categoryTree, mainCategories, subcategoriesOf]);

  const clearCategoryEdit = useCallback(() => {
    setEditingCategory(null);
    setCatDraft({
      name: '',
      nameHi: '',
      iconEmoji: catFormMode === 'sub' ? '📁' : '🛒',
      photoUrl: '',
      requiresLicence: false
    });
  }, [catFormMode]);

  const startEditCategory = (cat, asSub = false) => {
    setEditingCategory(cat);
    setCatView('form');
    setCatFormMode(asSub || cat.parentId ? 'sub' : 'main');
    const parent =
      typeof cat.parentId === 'object' && cat.parentId
        ? cat.parentId._id || cat.parentId.id
        : cat.parentId;
    setCatParentId(parent ? String(parent) : '');
    setCatDraft({
      name: cat.name || '',
      nameHi: cat.nameHi || '',
      iconEmoji: cat.iconEmoji || (asSub ? '📁' : '🛒'),
      photoUrl: cat.photoUrl || '',
      requiresLicence: Boolean(cat.requiresLicence)
    });
  };

  const onCategoryImageFile = (file) => {
    if (!file) return;
    if (!file.type?.startsWith('image/')) {
      notify('Please upload an image file');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      notify('Image must be under 4MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCatDraft((d) => ({ ...d, photoUrl: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  };

  const handleDeleteCategory = async (cat, isMain = false) => {
    const label = isMain ? 'main category (and its subcategories)' : 'subcategory';
    const message = `Delete ${label} "${cat.name}"? Products under it will be deactivated. This cannot be undone.`;
    const ok = askConfirm
      ? await askConfirm(message, 'Delete category')
      : window.confirm(message);
    if (!ok) return;
    try {
      await removeCategory(cat._id, { cascade: true, force: true });
      if (editingCategory && String(editingCategory._id) === String(cat._id)) clearCategoryEdit();
      notify(`Deleted "${cat.name}"`);
    } catch (err) {
      notify(err.message || 'Delete failed');
    }
  };

  const persistMainOrder = async (list) => {
    setReordering(true);
    try {
      await reorderCategoryList(list.map((c, idx) => ({ id: c._id, displayOrder: idx + 1 })));
      notify('Category order saved');
    } catch (err) {
      notify(err.message || 'Reorder failed');
    } finally {
      setReordering(false);
    }
  };

  const persistSubOrder = async (mainId, subs) => {
    setReordering(true);
    try {
      await reorderCategoryList(subs.map((c, idx) => ({ id: c._id, displayOrder: idx + 1 })));
      notify('Subcategory order saved');
    } catch (err) {
      notify(err.message || 'Reorder failed');
    } finally {
      setReordering(false);
    }
  };

  const onMainDrop = async (targetId) => {
    if (!dragMainId || String(dragMainId) === String(targetId)) {
      setDragMainId('');
      return;
    }
    const from = mainList.findIndex((c) => String(c._id) === String(dragMainId));
    const to = mainList.findIndex((c) => String(c._id) === String(targetId));
    if (from < 0 || to < 0) {
      setDragMainId('');
      return;
    }
    const next = [...mainList];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setMainList(next);
    setDragMainId('');
    await persistMainOrder(next);
  };

  const onSubDrop = async (mainId, targetSubId) => {
    if (!dragSub || String(dragSub.mainId) !== String(mainId)) {
      setDragSub(null);
      return;
    }
    if (String(dragSub.subId) === String(targetSubId)) {
      setDragSub(null);
      return;
    }
    setMainList((prev) =>
      prev.map((main) => {
        if (String(main._id) !== String(mainId)) return main;
        const subs = [...(main.subcategories || [])];
        const from = subs.findIndex((s) => String(s._id) === String(dragSub.subId));
        const to = subs.findIndex((s) => String(s._id) === String(targetSubId));
        if (from < 0 || to < 0) return main;
        const [moved] = subs.splice(from, 1);
        subs.splice(to, 0, moved);
        queueMicrotask(() => persistSubOrder(mainId, subs));
        return { ...main, subcategories: subs };
      })
    );
    setDragSub(null);
  };

  return (
    <div className="admin-cat">
      <div className="admin-cat-intro">
        <p>Add or edit categories, upload an icon, and drag to reorder. Sellers see only active categories.</p>
        {reordering ? <span className="admin-cat-saving">Saving order…</span> : null}
      </div>

      <div className="admin-cat-form-head">
        <div className="admin-cat-tabs">
          {[
            ['main', 'Main Category'],
            ['sub', 'Subcategory']
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setCatView('form');
                if (editingCategory) return;
                setCatFormMode(id);
                setCatDraft((d) => ({ ...d, iconEmoji: id === 'sub' ? '📁' : '🛒' }));
              }}
              disabled={Boolean(editingCategory) && catFormMode !== id}
              className={catView === 'form' && catFormMode === id ? 'is-active' : ''}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setCatView('tree')}
            className={catView === 'tree' ? 'is-active' : ''}
          >
            Live tree
          </button>
        </div>
        {editingCategory ? (
          <button
            type="button"
            onClick={clearCategoryEdit}
            className="admin-cat-cancel"
          >
            Cancel edit
          </button>
        ) : null}
      </div>

      {catView === 'form' ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const name = String(catDraft.name || '').trim();
            if (!name) return;
            if (catFormMode === 'sub' && !catParentId && !editingCategory) {
              notify('Select a parent main category for the subcategory.');
              return;
            }
            if (!editingCategory && !catDraft.photoUrl) {
              notify('Please upload a category image/icon');
              return;
            }
            setSavingCategory(true);
            try {
              const payload = {
                name,
                nameHi: catDraft.nameHi || '',
                iconEmoji: catDraft.iconEmoji || (catFormMode === 'sub' ? '📁' : '🛒'),
                photoUrl: catDraft.photoUrl || DEFAULT_CAT_PHOTO,
                requiresLicence: Boolean(catDraft.requiresLicence),
                parentId: catFormMode === 'sub' ? catParentId || null : null
              };
              if (editingCategory?._id) {
                await editCategory(editingCategory._id, payload);
                notify(`Updated "${name}"`);
                clearCategoryEdit();
              } else {
                await addCategory({ ...payload, isActive: true });
                notify(
                  catFormMode === 'sub' ? `Subcategory "${name}" created` : `Category "${name}" created`
                );
                clearCategoryEdit();
              }
            } catch (err) {
              notify(err.message || 'Failed to save category');
            } finally {
              setSavingCategory(false);
            }
          }}
          className="admin-cat-form"
        >
          <h4>
            {editingCategory
              ? `Edit: ${editingCategory.name}`
              : catFormMode === 'sub'
                ? 'Add Subcategory'
                : 'Add Main Category'}
          </h4>

          {catFormMode === 'sub' ? (
            <label className="form-field block">
              <span>Parent main category *</span>
              <SearchableSelect
                options={mainCategories.map((c) => ({ value: c._id, label: c.name }))}
                value={catParentId}
                onChange={setCatParentId}
                placeholder="Search main category…"
                required
              />
            </label>
          ) : null}

          <label className="form-field block">
            <span>Name *</span>
            <input
              required
              value={catDraft.name}
              onChange={(e) => setCatDraft((d) => ({ ...d, name: e.target.value }))}
              className={inputCls}
              placeholder=" "
            />
          </label>
          <label className="form-field block">
            <span>Hindi name</span>
            <input
              value={catDraft.nameHi}
              onChange={(e) => setCatDraft((d) => ({ ...d, nameHi: e.target.value }))}
              className={inputCls}
              placeholder=" "
            />
          </label>
          <label className="form-field block">
            <span>Emoji icon</span>
            <input
              value={catDraft.iconEmoji}
              onChange={(e) => setCatDraft((d) => ({ ...d, iconEmoji: e.target.value }))}
              className={inputCls}
              placeholder=" "
            />
          </label>

          <div>
            <p className="admin-cat-label">Image / icon {editingCategory ? '' : '*'}</p>
            <div className="admin-cat-image">
              <div className="admin-cat-preview">
                {catDraft.photoUrl ? (
                  <img
                    src={catDraft.photoUrl}
                    alt="Category"
                    className="w-full h-full object-cover"
                    onError={(ev) => {
                      ev.currentTarget.src = DEFAULT_CAT_PHOTO;
                    }}
                  />
                ) : (
                  <span>Preview</span>
                )}
              </div>
              <div className="space-y-2">
                <ImageUploadTile
                  label="Add Images"
                  onFiles={(files) => onCategoryImageFile(files[0])}
                />
                <UploadLimitHint />
                {catDraft.photoUrl ? (
                  <button
                    type="button"
                    onClick={() => setCatDraft((d) => ({ ...d, photoUrl: '' }))}
                    className="admin-cat-remove"
                  >
                    Remove image
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {catFormMode === 'main' ? (
            <label className="admin-cat-check">
              <input
                type="checkbox"
                checked={catDraft.requiresLicence}
                onChange={(e) => setCatDraft((d) => ({ ...d, requiresLicence: e.target.checked }))}
              />
              Regulated (requires seller licence) — e.g. Pharmacy
            </label>
          ) : null}

          <button
            type="submit"
            disabled={savingCategory}
            className="admin-cat-submit"
          >
            {savingCategory
              ? 'Saving…'
              : editingCategory
                ? 'Update Category'
                : catFormMode === 'sub'
                  ? 'Create Subcategory'
                  : 'Create Main Category'}
          </button>
        </form>
      ) : (
        <div className="admin-cat-tree">
          <h4>Live tree ({mainList.length} mains) — drag to reorder</h4>
          {mainList.map((main) => {
            const mainId = main._id;
            const open = expandedMainId === String(mainId);
            const subs = main.subcategories || [];
            const draggingMain = String(dragMainId) === String(mainId);
            return (
              <div
                key={mainId}
                className={`admin-cat-main ${draggingMain ? 'is-dragging' : ''}`}
                draggable
                onDragStart={(e) => {
                  setDragMainId(String(mainId));
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  onMainDrop(mainId);
                }}
                onDragEnd={() => setDragMainId('')}
              >
                <div className="admin-cat-row">
                  <span className="admin-cat-grip" aria-hidden>
                    ⋮⋮
                  </span>
                  <img
                    src={main.photoUrl || DEFAULT_CAT_PHOTO}
                    alt=""
                    className="admin-cat-thumb"
                    onError={(ev) => {
                      ev.currentTarget.src = DEFAULT_CAT_PHOTO;
                    }}
                  />
                  <div className="admin-cat-name">
                    <p>
                      {main.iconEmoji} {main.name}
                      {main.nameHi ? <span> · {main.nameHi}</span> : null}
                    </p>
                    <p className="admin-cat-meta">
                      {subs.length} sub
                      {main.requiresLicence ? ' · licence' : ''}
                      {main.isActive === false ? ' · inactive' : ''}
                    </p>
                    <button type="button" className="admin-cat-btn" aria-expanded={open}
                      onClick={() => setExpandedMainId(open ? '' : String(mainId))}>
                      {open ? 'Hide' : 'Show'} subcategories
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => startEditCategory(main, false)}
                    className="admin-cat-btn"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const turningOn = main.isActive === false;
                      const message = turningOn
                        ? `Turn on category "${main.name}"?`
                        : `Turn off category "${main.name}"?`;
                      const ok = askConfirm
                        ? await askConfirm(message, 'Change status?', {
                            confirmLabel: 'Yes',
                            cancelLabel: 'No',
                            danger: !turningOn
                          })
                        : window.confirm(message);
                      if (!ok) return;
                      try {
                        await toggleCategoryActive(mainId, turningOn);
                        notify(turningOn ? 'Category activated' : 'Category deactivated');
                      } catch (err) {
                        notify(err.message, 'error');
                      }
                    }}
                    className={`admin-cat-btn ${main.isActive === false ? 'is-on' : 'is-off'}`}
                  >
                    {main.isActive === false ? 'On' : 'Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCategory(main, true)}
                    className="admin-cat-btn is-del"
                  >
                    Del
                  </button>
                </div>
                {open ? (
                  <div className="admin-cat-subs">
                    {subs.length === 0 ? (
                      <p className="admin-cat-empty">No subcategories yet</p>
                    ) : null}
                    {subs.map((sub) => (
                      <div
                        key={sub._id}
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setDragSub({ mainId: String(mainId), subId: String(sub._id) });
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'move';
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onSubDrop(mainId, sub._id);
                        }}
                        onDragEnd={() => setDragSub(null)}
                        className={`admin-cat-sub ${dragSub?.subId === String(sub._id) ? 'is-dragging' : ''}`}
                      >
                        <span className="admin-cat-grip" aria-hidden>
                          ⋮⋮
                        </span>
                        <img
                          src={sub.photoUrl || main.photoUrl || DEFAULT_CAT_PHOTO}
                          alt=""
                          className="admin-cat-thumb is-sub"
                        />
                        <div className="admin-cat-name">
                          <p>{sub.name}</p>
                          <p className="admin-cat-meta">{sub.slug}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => startEditCategory(sub, true)}
                          className="admin-cat-btn"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const turningOn = sub.isActive === false;
                            const message = turningOn
                              ? `Turn on subcategory "${sub.name}"?`
                              : `Turn off subcategory "${sub.name}"?`;
                            const ok = askConfirm
                              ? await askConfirm(message, 'Change status?', {
                                  confirmLabel: 'Yes',
                                  cancelLabel: 'No',
                                  danger: !turningOn
                                })
                              : window.confirm(message);
                            if (!ok) return;
                            try {
                              await toggleCategoryActive(sub._id, turningOn);
                            } catch (err) {
                              notify(err.message, 'error');
                            }
                          }}
                          className={`admin-cat-btn ${sub.isActive === false ? 'is-on' : 'is-off'}`}
                        >
                          {sub.isActive === false ? 'On' : 'Off'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(sub, false)}
                          className="admin-cat-btn is-del"
                        >
                          Del
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
