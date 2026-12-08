import { FormEvent, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Drawer } from '../../components/ui/Drawer';
import { useToast } from '../../components/ui/ToastProvider';
import { Pagination, usePagination } from '../../components/ui/Pagination';
import { stockStatusTone } from '../../components/ui/status';
import { fetchAllPages } from '../../lib/fetchAllPages';

type Category = { id: string; name: string };
type Product = { id: string; name: string; brand: string | null; condition: string; sale_price: number; cost_price: number; quantity: number; minimum_stock: number; active: boolean; category_id: string | null; image_url: string | null; image_urls: string[] | null; show_on_site: boolean; variant_group_id?: string | null; variant_label?: string | null; categories?: { name: string } | { name: string }[] | null };
type ProductPhoto = { id: string; url: string; file?: File };
type VariantDraft = { id?: string; label: string; quantity: string; minimum_stock: string };
type ProductGroup = { id: string; product: Product; variants: Product[]; totalSold: number };
type MovementType = 'entry' | 'exit' | 'adjustment';
type PaidSaleItem = { product_id: string; quantity: number; sales?: { total: number; cancelled_at: string | null; payments?: { amount: number; paid_at: string | null }[] | { amount: number; paid_at: string | null } | null } | { total: number; cancelled_at: string | null; payments?: { amount: number; paid_at: string | null }[] | { amount: number; paid_at: string | null } | null }[] | null };

const movementLabels = { entry: 'Entrada', exit: 'Saída', adjustment: 'Ajuste' };
const suggestedCategories = ['Acessórios', 'Carregadores e cabos', 'Fones e áudio', 'Informática', 'Para o carro', 'Smartwatch', 'Utilidades', 'Perfumes', 'Perfumes masculinos', 'Perfumes femininos', 'Perfumes unissex', 'Outros perfumes', 'iPhones', 'Xiaomi'];
const money = (value: number) => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const categoryName = (value: Product['categories']) => Array.isArray(value) ? value[0]?.name : value?.name;
const isPerfumeCategory = (value: string | undefined) => /^(perfumes? (masculinos?|femininos?|unissex)|outros perfumes)$/i.test(value || '');
const margin = (product: Product) => {
  const cost = Number(product.cost_price || 0);
  const salePrice = Number(product.sale_price || 0);
  return cost > 0 && salePrice > 0 ? ((salePrice - cost) / cost) * 100 : null;
};

export function ProductsPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Product[]>([]); const [categories, setCategories] = useState<Category[]>([]);
  const [bestSellerUnits, setBestSellerUnits] = useState<Record<string, number>>({}); const [bestSellerError, setBestSellerError] = useState(''); const [productView, setProductView] = useState<'all' | 'best_sellers'>('all');
  const [search, setSearch] = useState(''); const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [name, setName] = useState(''); const [price, setPrice] = useState(''); const [cost, setCost] = useState(''); const [quantity, setQuantity] = useState(''); const [minimumStock, setMinimumStock] = useState(''); const [categoryId, setCategoryId] = useState(''); const [photos, setPhotos] = useState<ProductPhoto[]>([]); const [showOnSite, setShowOnSite] = useState(true); const [variantMode, setVariantMode] = useState(false); const [variants, setVariants] = useState<VariantDraft[]>([]);
  const [open, setOpen] = useState(false); const [editing, setEditing] = useState<Product | null>(null); const [menuId, setMenuId] = useState('');
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false); const [categoryNameInput, setCategoryNameInput] = useState(''); const [categoryError, setCategoryError] = useState(''); const [categorySaving, setCategorySaving] = useState(false);
  const [movementProduct, setMovementProduct] = useState<Product | null>(null); const [movementType, setMovementType] = useState<MovementType>('entry'); const [movementQuantity, setMovementQuantity] = useState(''); const [reason, setReason] = useState('');
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; description: string; confirmLabel: string; run: () => void } | null>(null);

  async function load() {
    const client = supabase;
    if (!client) { setError('Banco de dados não configurado.'); return; }
    const [productResult, categoryResult, soldItemsResult] = await Promise.all([
      fetchAllPages<Product>((from, to) => client.from('products').select('id,name,brand,condition,sale_price,cost_price,quantity,minimum_stock,active,category_id,image_url,image_urls,show_on_site,variant_group_id,variant_label,categories(name)').is('archived_at', null).order('created_at', { ascending: false }).range(from, to)),
      client.from('categories').select('id,name').is('archived_at', null).order('name'),
      fetchAllPages<PaidSaleItem>((from, to) => client.from('sale_items').select('product_id,quantity,sales!inner(total,cancelled_at,payments(amount,paid_at))').range(from, to)),
    ]);
    if (productResult.error || categoryResult.error) {
      console.error('Falha ao carregar catálogo do admin:', productResult.error || categoryResult.error);
      setError('Não foi possível carregar os produtos. Atualize a página e, se persistir, confira a conexão e as migrações do catálogo.');
      return;
    }
    setError('');
    setRows(productResult.data);
    setCategories((categoryResult.data || []) as Category[]);
    if (soldItemsResult.error) setBestSellerError('Não foi possível carregar o ranking de vendas.');
    else {
      const units: Record<string, number> = {};
      for (const item of soldItemsResult.data) {
        const sale = Array.isArray(item.sales) ? item.sales[0] : item.sales;
        if (!sale || sale.cancelled_at || Number(sale.total) <= 0) continue;
        const payments = Array.isArray(sale.payments) ? sale.payments : sale.payments ? [sale.payments] : [];
        const received = payments.filter(payment => Boolean(payment.paid_at)).reduce((sum, payment) => sum + Number(payment.amount), 0);
        if (received < Number(sale.total)) continue;
        units[item.product_id] = (units[item.product_id] || 0) + Number(item.quantity);
      }
      setBestSellerUnits(units);
      setBestSellerError('');
    }
  }
  useEffect(() => { load(); }, []);
  async function addCategory(event: FormEvent) {
    event.preventDefault(); if (!supabase) { setCategoryError('Não foi possível conectar ao catálogo.'); return; }
    const name = categoryNameInput.trim(); if (!name) return;
    if (categories.some(category => category.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { setCategoryError('Essa categoria já existe.'); return; }
    setCategorySaving(true); setCategoryError('');
    const result = await supabase.from('categories').insert({ name }).select('id,name').single();
    if (result.error || !result.data) { setCategoryError(result.error?.code === '23505' ? 'Essa categoria já existe.' : 'Não foi possível salvar a categoria.'); setCategorySaving(false); return; }
    setCategories(current => [...current, result.data as Category].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
    if (open) setCategoryId(result.data.id);
    setCategoryNameInput(''); setCategorySaving(false); toast.success('Categoria criada. Agora você já pode atribuí-la aos produtos.');
  }
  async function addSuggestedCategories() {
    if (!supabase) { setCategoryError('Não foi possível conectar ao catálogo.'); return; }
    const existing = new Set(categories.map(category => category.name.toLocaleLowerCase()));
    const missing = suggestedCategories.filter(name => !existing.has(name.toLocaleLowerCase()));
    if (!missing.length) { setCategoryError('As categorias sugeridas já foram criadas.'); return; }
    setCategorySaving(true); setCategoryError('');
    const result = await supabase.from('categories').insert(missing.map(name => ({ name }))).select('id,name');
    if (result.error) { setCategoryError('Não foi possível criar as categorias sugeridas. Tente novamente.'); setCategorySaving(false); return; }
    setCategories(current => [...current, ...((result.data || []) as Category[])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')));
    setCategorySaving(false); toast.success(`${result.data?.length || 0} categorias adicionadas.`);
  }
  function clearPhotoPreviews() { photos.forEach(photo => { if (photo.file) URL.revokeObjectURL(photo.url); }); setPhotos([]); }
  function cancelEditor() { clearPhotoPreviews(); setOpen(false); }
  function startNew() { clearPhotoPreviews(); setEditing(null); setName(''); setPrice(''); setCost(''); setQuantity(''); setMinimumStock(''); setCategoryId(''); setShowOnSite(true); setVariantMode(false); setVariants([]); setError(''); setOpen(true); setMenuId(''); }
  function startEdit(product: Product) {
    clearPhotoPreviews();
    const groupRows = product.variant_group_id ? rows.filter(row => row.variant_group_id === product.variant_group_id).sort((a, b) => (a.variant_label || '').localeCompare(b.variant_label || '', 'pt-BR', { numeric: true })) : [];
    const imageUrls = product.image_urls?.length ? product.image_urls : product.image_url ? [product.image_url] : [];
    setPhotos(imageUrls.map((url, index) => ({ id: `saved-${index}-${url}`, url })));
    setEditing(product); setName(product.name); setPrice(String(product.sale_price)); setCost(String(product.cost_price || '')); setQuantity(String(product.quantity)); setMinimumStock(String(product.minimum_stock)); setCategoryId(product.category_id || ''); setShowOnSite(product.show_on_site);
    setVariantMode(groupRows.length > 0);
    setVariants(groupRows.map(row => ({ id: row.id, label: row.variant_label || '', quantity: String(row.quantity), minimum_stock: String(row.minimum_stock) })));
    setError(''); setOpen(true); setMenuId('');
  }
  function addVariant() { setVariants(current => [...current, { label: '', quantity: '0', minimum_stock: '0' }]); }
  function addPhotos(files: File[]) {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const valid = files.filter(file => allowedTypes.includes(file.type) && file.size <= 5 * 1024 * 1024);
    if (valid.length !== files.length) setError('Escolha fotos JPG, PNG ou WebP com até 5 MB cada.');
    else setError('');
    setPhotos(current => [...current, ...valid.map(file => ({ id: crypto.randomUUID(), url: URL.createObjectURL(file), file }))]);
  }
  function removePhoto(id: string) {
    const photo = photos.find(item => item.id === id);
    if (photo?.file) URL.revokeObjectURL(photo.url);
    setPhotos(current => current.filter(item => item.id !== id));
  }
  function setCoverPhoto(id: string) {
    setPhotos(current => { const index = current.findIndex(item => item.id === id); return index <= 0 ? current : [current[index], ...current.filter((_, photoIndex) => photoIndex !== index)]; });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) { setError('Não foi possível conectar ao catálogo.'); return; }
    if (variantMode) {
      const normalized = variants.map(item => ({ ...item, label: item.label.trim(), amount: Number(item.quantity), minimum: Number(item.minimum_stock || 0) }));
      if (!normalized.length || normalized.some(item => !item.label || !Number.isInteger(item.amount) || item.amount < 0 || !Number.isInteger(item.minimum) || item.minimum < 0)) { setError('Adicione ao menos um número e informe estoques inteiros válidos.'); return; }
      if (new Set(normalized.map(item => item.label.toLocaleLowerCase())).size !== normalized.length) { setError('Cada número só pode aparecer uma vez neste produto.'); return; }
      const keptIds = new Set(normalized.map(item => item.id).filter(Boolean));
      const removedWithStock = editing?.variant_group_id && rows.some(row => row.variant_group_id === editing.variant_group_id && !keptIds.has(row.id) && row.quantity > 0);
      if (removedWithStock) { setError('Zere o estoque de um número antes de removê-lo.'); return; }
    }
    setSaving(true); setError('');
    const productId = variantMode ? editing?.variant_group_id || crypto.randomUUID() : editing?.id || crypto.randomUUID();
    const uploadedPaths: string[] = [];
    const uploadedUrls = new Map<string, string>();
    for (const photo of photos) {
      if (!photo.file) continue;
      const extension = photo.file.type === 'image/png' ? 'png' : photo.file.type === 'image/webp' ? 'webp' : 'jpg';
      const uploadedPath = `${productId}/${crypto.randomUUID()}.${extension}`;
      const upload = await supabase.storage.from('product-images').upload(uploadedPath, photo.file, { contentType: photo.file.type, cacheControl: '31536000', upsert: false });
      if (upload.error) {
        if (uploadedPaths.length) await supabase.storage.from('product-images').remove(uploadedPaths);
        setError('Não foi possível enviar todas as fotos. Tente novamente.'); setSaving(false); return;
      }
      uploadedPaths.push(uploadedPath);
      uploadedUrls.set(photo.id, supabase.storage.from('product-images').getPublicUrl(uploadedPath).data.publicUrl);
    }
    const nextImageUrls = photos.map(photo => uploadedUrls.get(photo.id) || photo.url);
    const nextImageUrl = nextImageUrls[0] || null;
    const previousImageUrls = editing?.image_urls?.length ? editing.image_urls : editing?.image_url ? [editing.image_url] : [];
    if (variantMode) {
      const { error: saveError } = await supabase.rpc('save_product_size_group', {
        p_variant_group_id: productId,
        p_name: name.trim(),
        p_sale_price: Number(price),
        p_cost_price: Number(cost || 0),
        p_category_id: categoryId || null,
        p_image_url: nextImageUrl,
        p_image_urls: nextImageUrls,
        p_show_on_site: showOnSite,
        p_variants: variants.map(item => ({ id: item.id || null, label: item.label.trim(), quantity: Number(item.quantity), minimum_stock: Number(item.minimum_stock || 0) })),
      });
      if (saveError) {
        if (uploadedPaths.length) await supabase.storage.from('product-images').remove(uploadedPaths);
        setError(saveError.message.includes('Zere o estoque') || saveError.message.includes('numerações') ? saveError.message : 'Não foi possível salvar as variações. Confira os tamanhos e tente novamente.'); setSaving(false); return;
      }
      const marker = '/storage/v1/object/public/product-images/';
      const removedPaths = previousImageUrls.filter(url => !nextImageUrls.includes(url)).map(url => url.includes(marker) ? decodeURIComponent(url.split(marker)[1].split('?')[0]) : '').filter(Boolean);
      if (removedPaths.length) await supabase.storage.from('product-images').remove(removedPaths);
      await load();
      clearPhotoPreviews(); setOpen(false); setEditing(null); setVariants([]); setVariantMode(false);
      toast.success(editing ? 'Produto e numerações atualizados.' : 'Produto com numerações cadastrado.'); setSaving(false); return;
    }
    const payload = { name: name.trim(), sale_price: Number(price), cost_price: Number(cost || 0), quantity: Number(quantity), minimum_stock: Number(minimumStock || 0), category_id: categoryId || null, image_url: nextImageUrl, image_urls: nextImageUrls, show_on_site: showOnSite };
    const columns = 'id,name,brand,condition,sale_price,cost_price,quantity,minimum_stock,active,category_id,image_url,image_urls,show_on_site,variant_group_id,variant_label,categories(name)';
    const result = editing
      ? await supabase.from('products').update(payload).eq('id', productId).select(columns).single()
      : await supabase.from('products').insert({ id: productId, ...payload }).select(columns).single();
    if (result.error || !result.data) {
      if (uploadedPaths.length) await supabase.storage.from('product-images').remove(uploadedPaths);
      setError('Não foi possível salvar o produto. Verifique os dados.'); setSaving(false); return;
    }
    const marker = '/storage/v1/object/public/product-images/';
    const removedPaths = previousImageUrls.filter(url => !nextImageUrls.includes(url)).map(url => url.includes(marker) ? decodeURIComponent(url.split(marker)[1].split('?')[0]) : '').filter(Boolean);
    if (removedPaths.length) await supabase.storage.from('product-images').remove(removedPaths);
    setRows(prev => editing ? prev.map(row => row.id === productId ? result.data as unknown as Product : row) : [result.data as unknown as Product, ...prev]);
    clearPhotoPreviews(); setOpen(false); setEditing(null);
    toast.success(editing ? 'Produto atualizado com sucesso.' : 'Produto cadastrado com sucesso.'); setSaving(false);
  }
  async function deactivate(product: Product, confirmed = false) { if (!supabase) return; setMenuId(''); if (product.active && !confirmed) { setPendingConfirm({ title: 'Desativar produto?', description: `${product.name} e suas numerações deixam de aparecer para venda.`, confirmLabel: 'Desativar', run: () => deactivate(product, true) }); return; } const nextActive = !product.active; let query = supabase.from('products').update({ active: nextActive }); query = product.variant_group_id ? query.eq('variant_group_id', product.variant_group_id) : query.eq('id', product.id); const result = await query; if (result.error) { setError(`Não foi possível ${nextActive ? 'reativar' : 'desativar'} o produto.`); return; } setRows(prev => prev.map(row => product.variant_group_id ? row.variant_group_id === product.variant_group_id ? { ...row, active: nextActive } : row : row.id === product.id ? { ...row, active: nextActive } : row)); toast.success(nextActive ? 'Produto reativado.' : 'Produto desativado.'); }
  async function archive(product: Product, confirmed = false) { if (!supabase) return; setMenuId(''); if (!confirmed) { setPendingConfirm({ title: 'Excluir produto?', description: `${product.name} e suas numerações serão removidos da lista de produtos.`, confirmLabel: 'Excluir', run: () => archive(product, true) }); return; } let query = supabase.from('products').update({ archived_at: new Date().toISOString(), active: false }); query = product.variant_group_id ? query.eq('variant_group_id', product.variant_group_id) : query.eq('id', product.id); const result = await query; if (result.error) { setError('Não foi possível excluir o produto.'); return; } setRows(prev => prev.filter(row => product.variant_group_id ? row.variant_group_id !== product.variant_group_id : row.id !== product.id)); toast.success('Produto excluído.'); }
  function openMovement(product: Product) { setMovementProduct(product); setMovementType('entry'); setMovementQuantity(''); setReason(''); setError(''); setMenuId(''); }
  async function saveMovement(event: FormEvent) { event.preventDefault(); if (!supabase || !movementProduct) return; const amount = Number(movementQuantity); if (!amount || amount <= 0 || !reason.trim()) { setError('Informe uma quantidade válida e o motivo da movimentação.'); return; } if (movementType === 'exit' && amount > movementProduct.quantity) { setError('A saída não pode ser maior que o estoque atual.'); return; } setSaving(true); setError(''); const nextQuantity = movementType === 'entry' ? movementProduct.quantity + amount : movementType === 'exit' ? movementProduct.quantity - amount : amount; const movement = await supabase.from('stock_movements').insert({ product_id: movementProduct.id, movement_type: movementType, quantity: amount, reason: reason.trim() }); const product = movement.error ? movement : await supabase.from('products').update({ quantity: nextQuantity }).eq('id', movementProduct.id).select('id,name,brand,condition,sale_price,cost_price,quantity,minimum_stock,active,category_id,image_url,image_urls,show_on_site,variant_group_id,variant_label,categories(name)').single(); if (movement.error || product.error || !product.data) { setError('Não foi possível registrar a movimentação.'); setSaving(false); return; } setRows(prev => prev.map(row => row.id === movementProduct.id ? product.data as unknown as Product : row)); setMovementProduct(null); toast.success(`${movementLabels[movementType]} registrada com sucesso.`); setSaving(false); }
  const productGroups = useMemo(() => {
    const groups = new Map<string, Product[]>();
    for (const row of rows) { const key = row.variant_group_id || row.id; groups.set(key, [...(groups.get(key) || []), row]); }
    return [...groups.entries()].map(([id, products]) => {
      const variants = products.filter(product => product.variant_group_id).sort((a, b) => (a.variant_label || '').localeCompare(b.variant_label || '', 'pt-BR', { numeric: true }));
      const product = variants[0] || products[0];
      const totalSold = products.reduce((sum, item) => sum + Number(bestSellerUnits[item.id] || 0), 0);
      return { id, product, variants, totalSold } as ProductGroup;
    });
  }, [rows, bestSellerUnits]);
  const visibleRows = useMemo(() => { const normalized = search.trim().toLocaleLowerCase(); return productGroups.filter(group => { const row = group.product; const assignedCategory = categoryName(row.categories); const matchesCategory = categoryFilter === 'Todas' || (categoryFilter === 'Perfumes' ? isPerfumeCategory(assignedCategory) : assignedCategory === categoryFilter); return (productView === 'all' || group.totalSold > 0) && (!normalized || row.name.toLocaleLowerCase().includes(normalized) || (row.brand || '').toLocaleLowerCase().includes(normalized) || (assignedCategory || '').toLocaleLowerCase().includes(normalized) || group.variants.some(item => (item.variant_label || '').toLocaleLowerCase().includes(normalized))) && matchesCategory; }).sort((first, second) => productView === 'best_sellers' ? second.totalSold - first.totalSold || first.product.name.localeCompare(second.product.name, 'pt-BR') : 0); }, [productGroups, search, categoryFilter, productView]);
  const { page, setPage, pageCount, pageItems } = usePagination(visibleRows, 20);

  return <section className="content">
    <div className="page-toolbar-top"><span className="page-toolbar-count">{`${visibleRows.length} ${visibleRows.length === 1 ? 'produto' : 'produtos'}`}</span><div className="product-toolbar-actions"><button className="btn" type="button" onClick={() => { setCategoryError(''); setManageCategoriesOpen(true); }}>Gerenciar categorias</button><button className="btn primary" onClick={startNew}><span aria-hidden="true">+</span> Produto</button></div></div>
    <div className="product-view-tabs" role="tablist" aria-label="Visão dos produtos"><button type="button" role="tab" aria-selected={productView === 'all'} className={`btn${productView === 'all' ? ' active' : ''}`} onClick={() => setProductView('all')}>Todos os produtos <span>{productGroups.length}</span></button><button type="button" role="tab" aria-selected={productView === 'best_sellers'} className={`btn${productView === 'best_sellers' ? ' active' : ''}`} onClick={() => setProductView('best_sellers')}>Mais vendidos <span>{new Set(Object.keys(bestSellerUnits).map(id => rows.find(row => row.id === id)?.variant_group_id || id)).size}</span></button></div>
    {productView === 'best_sellers' && bestSellerError && <div className="error" role="alert">{bestSellerError} <button type="button" className="btn" onClick={load}>Tentar novamente</button></div>}
    {error && !open && !movementProduct && rows.length > 0 && <div className="error" role="alert">{error}</div>}
    {!open && !movementProduct && <div className="list-tools"><label className="list-search"><span className="sr-only">Buscar produtos</span><input className="input" placeholder="Buscar por nome ou marca" value={search} onChange={e => setSearch(e.target.value)} /></label><label className="sort-control">Categoria <select className="select" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}><option>Todas</option>{categories.map(category => <option key={category.id}>{category.name}</option>)}</select></label></div>}
    {movementProduct && <form className="form-card" onSubmit={saveMovement}><h3>Ajustar estoque · {movementProduct.name}</h3><div className="form-grid"><div className="field"><label htmlFor="movement-type">Tipo <span className="required">*</span></label><select id="movement-type" className="select" value={movementType} onChange={e => setMovementType(e.target.value as MovementType)}><option value="entry">Entrada</option><option value="exit">Saída</option><option value="adjustment">Ajuste</option></select></div><div className="field"><label htmlFor="movement-quantity">Quantidade <span className="required">*</span></label><input id="movement-quantity" className="input" type="number" min="1" value={movementQuantity} onChange={e => setMovementQuantity(e.target.value)} required /></div><div className="field full"><label htmlFor="movement-reason">Motivo <span className="required">*</span></label><input id="movement-reason" className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="Ex.: compra do fornecedor" required /></div></div><p className="muted">Estoque atual: {movementProduct.quantity} unidades.</p>{error && <div className="error" role="alert">{error}</div>}<div className="actions"><button type="button" className="btn" onClick={() => setMovementProduct(null)}>Cancelar</button><button className="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Registrar movimentação'}</button></div></form>}
    <ConfirmDialog open={!!pendingConfirm} title={pendingConfirm?.title || ''} description={pendingConfirm?.description} confirmLabel={pendingConfirm?.confirmLabel} destructive onConfirm={() => { const run = pendingConfirm?.run; setPendingConfirm(null); run?.(); }} onCancel={() => setPendingConfirm(null)} />
    <Drawer open={open} onClose={cancelEditor} title={editing ? 'Editar produto' : 'Novo produto'} description={editing?.name || 'Cadastre preço de custo, venda e estoque inicial.'}>
      <form onSubmit={submit}>
        <div className="form-grid">
          <div className="field"><label htmlFor="product-name">Nome <span className="required">*</span></label><input id="product-name" className="input" value={name} onChange={e => setName(e.target.value)} required /></div>
          <div className="field"><label htmlFor="product-category">Categoria</label><select id="product-category" className="select" value={categoryId} onChange={e => setCategoryId(e.target.value)}><option value="">Sem categoria</option>{categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
          <div className="field"><label htmlFor="product-cost">Preço de custo <span className="required">*</span></label><input id="product-cost" className="input" type="number" min="0" step="0.01" value={cost} onChange={e => setCost(e.target.value)} required /></div>
          <div className="field"><label htmlFor="product-price">Preço de venda <span className="required">*</span></label><input id="product-price" className="input" type="number" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} required /></div>
          {!editing && <div className="field full"><label className="hours-closed-toggle"><input type="checkbox" checked={variantMode} onChange={event => { setVariantMode(event.target.checked); if (event.target.checked && variants.length === 0) addVariant(); }} disabled={saving} /> Este produto tem variações de numeração</label><span className="muted">Cadastre cada tamanho e controle o estoque separadamente.</span></div>}
          {variantMode ? <div className="field full product-variants-editor"><div><strong>Numerações e estoque</strong><span className="muted">Use o formato que aparece na etiqueta, por exemplo 35/36.</span></div>{variants.map((variant, index) => <div className="product-variant-edit-row" key={variant.id || `new-${index}`}><div className="field"><label htmlFor={`variant-label-${index}`}>Número</label><input id={`variant-label-${index}`} className="input" value={variant.label} onChange={event => setVariants(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item))} placeholder="35/36" maxLength={24} required /></div><div className="field"><label htmlFor={`variant-stock-${index}`}>Estoque</label><input id={`variant-stock-${index}`} className="input" type="number" min="0" step="1" value={variant.quantity} onChange={event => setVariants(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} required /></div><div className="field"><label htmlFor={`variant-minimum-${index}`}>Mínimo</label><input id={`variant-minimum-${index}`} className="input" type="number" min="0" step="1" value={variant.minimum_stock} onChange={event => setVariants(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, minimum_stock: event.target.value } : item))} /></div><button type="button" className="btn" onClick={() => setVariants(current => current.filter((_, itemIndex) => itemIndex !== index))} disabled={saving} aria-label={`Remover número ${variant.label || index + 1}`}>Remover</button></div>)}<button type="button" className="btn" onClick={addVariant} disabled={saving}>+ Adicionar numeração</button><span className="muted">Para remover um número com estoque, movimente as unidades antes e deixe o saldo em zero.</span></div> : <><div className="field"><label htmlFor="product-quantity">Quantidade <span className="required">*</span></label><input id="product-quantity" className="input" type="number" min="0" value={quantity} onChange={e => setQuantity(e.target.value)} required /></div><div className="field"><label htmlFor="product-minimum">Estoque mínimo</label><input id="product-minimum" className="input" type="number" min="0" value={minimumStock} onChange={e => setMinimumStock(e.target.value)} /></div></>}
          <div className="field full"><label htmlFor="product-image">Fotos do produto</label><input id="product-image" className="input" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={saving} onChange={event => { const selected = Array.from(event.target.files || []); if (selected.length) addPhotos(selected); event.currentTarget.value = ''; }} /><span className="muted">JPG, PNG ou WebP · até 5 MB cada. A primeira foto é a capa do produto.</span>{photos.length > 0 && <div className="product-photo-grid">{photos.map((photo, index) => <div className="product-photo-item" key={photo.id}><img src={photo.url} alt={`Foto ${index + 1} de ${name || 'produto'}`} /><div className="product-photo-actions">{index === 0 ? <span className="product-photo-cover">Capa</span> : <button type="button" className="product-photo-action" onClick={() => setCoverPhoto(photo.id)} disabled={saving}>Usar como capa</button>}<button type="button" className="product-photo-remove" aria-label={`Remover foto ${index + 1}`} onClick={() => removePhoto(photo.id)} disabled={saving}>Remover</button></div></div>)}</div>}</div>
          <div className="field full"><label className="hours-closed-toggle"><input type="checkbox" checked={showOnSite} onChange={event => setShowOnSite(event.target.checked)} disabled={saving} /> Exibir este produto no site</label><span className="muted">A foto e o preço de venda aparecerão no catálogo público; custo e estoque ficam somente no admin.</span></div>
        </div>
        {error && <div className="error" role="alert" style={{ marginTop: 16 }}>{error}</div>}
        <div className="actions"><button type="button" className="btn" onClick={cancelEditor}>Cancelar</button><button className="btn primary" disabled={saving}>{saving ? 'Salvando…' : editing ? 'Salvar alterações' : 'Salvar produto'}</button></div>
      </form>
    </Drawer>
    <Drawer open={manageCategoriesOpen} onClose={() => setManageCategoriesOpen(false)} title="Categorias da loja" description="Crie categorias e atribua cada uma aos produtos. Produtos publicados aparecem agrupados por categoria na página da loja.">
      <div className="category-manager"><form className="category-create-form" onSubmit={addCategory}><div className="field"><label htmlFor="new-category-name">Nova categoria</label><input id="new-category-name" className="input" value={categoryNameInput} onChange={event => setCategoryNameInput(event.target.value)} placeholder="Ex.: Capas e películas" maxLength={60} required /></div><button className="btn primary" disabled={categorySaving}>{categorySaving ? 'Salvando…' : 'Adicionar'}</button></form>
        <button className="btn category-seed-button" type="button" onClick={addSuggestedCategories} disabled={categorySaving}>Adicionar categorias sugeridas</button>
        {categoryError && <div className="error" role="alert">{categoryError}</div>}
        <h4>Categorias disponíveis <span>{categories.length}</span></h4>
        {categories.length ? <ul className="category-list">{categories.map(category => <li key={category.id}><span>{category.name}</span><small>{rows.filter(row => row.category_id === category.id).length} produtos</small></li>)}</ul> : <p className="muted">Ainda não há categorias. Adicione uma ou use as sugestões.</p>}
        <p className="muted category-manager-note">Depois de criar uma categoria, abra um produto e escolha-a no campo Categoria. A página pública usa essa mesma classificação.</p>
      </div>
    </Drawer>
    {rows.length === 0 ? error ? <section className="panel empty error-state" role="alert"><p>{error}</p><button className="btn primary" onClick={load}>Tentar novamente</button></section> : <section className="panel"><EmptyState icon="box" title="Nenhum produto cadastrado" description="Cadastre peças, acessórios e serviços para controlar preços e estoque." actionLabel="Cadastre primeiro produto" actionTo="/admin/produtos" example="Depois você verá quantidade disponível, estoque mínimo e alertas." /></section> : visibleRows.length === 0 ? <section className="panel"><EmptyState icon="chart" title="Ainda não há produtos vendidos" description={productView === 'best_sellers' ? 'As vendas pagas aparecerão aqui, ordenadas pelas unidades vendidas. Fiados pendentes ficam fora do ranking.' : 'Nenhum produto corresponde aos filtros selecionados.'} actionLabel={productView === 'best_sellers' ? 'Ver todos os produtos' : 'Limpar busca'} actionTo="/admin/produtos" /></section> : <><div className="table-wrap"><table className="table table-sticky-actions products-table"><thead><tr><th>Produto</th>{productView === 'best_sellers' && <th>Unidades vendidas</th>}<th>Preço de custo</th><th>Venda</th><th>Ganho sobre custo</th><th>Estoque por número</th><th>Ações</th></tr></thead><tbody>{pageItems.map(group => { const row = group.product; const productMargin = margin(row); const isPublic = group.variants.length ? group.variants.some(item => item.active && item.show_on_site) : row.active && row.show_on_site; const assignedCategory = categoryName(row.categories); const thumbnail = row.image_url || row.image_urls?.find(url => url.trim()); const totalQuantity = group.variants.length ? group.variants.reduce((sum, item) => sum + item.quantity, 0) : row.quantity; const stock = (item: Product) => { const status = stockStatusTone(item); return <div className="product-stock-cell" key={item.id}><strong>{item.variant_label || 'Estoque'} · {item.quantity} un.</strong><Badge tone={status.tone}>{status.label}</Badge><button type="button" className="product-photo-action" onClick={() => openMovement(item)}>Movimentar</button></div>; }; return <tr key={group.id}><td><div className="product-name-cell">{thumbnail && <img className="product-thumbnail" src={thumbnail} alt={`Foto de ${row.name}`} loading="lazy" />}<div className="product-name-details"><strong>{row.name}</strong><Badge tone={isPublic ? 'success' : 'neutral'}>{isPublic ? 'No site' : 'Oculto'}</Badge><span className="product-category-label">{assignedCategory || 'Sem categoria'}</span>{row.brand && <span className="muted">{row.brand}</span>}{group.variants.length > 0 && <span className="muted">{group.variants.length} numeração(ões)</span>}</div></div></td>{productView === 'best_sellers' && <td><strong>{group.totalSold} un.</strong></td>}<td>{money(row.cost_price)}</td><td>{money(row.sale_price)}</td><td>{productMargin === null ? <span className="muted">Definir venda</span> : <span className={`margin-value${productMargin < 20 ? ' is-low' : ''}`}>{productMargin.toFixed(1)}%</span>}</td><td>{group.variants.length ? <div className="product-variant-stock-list">{group.variants.map(stock)}<strong>Total: {totalQuantity} un.</strong></div> : stock(row)}</td><td className="action-cell"><div className="product-actions"><button type="button" className="btn" onClick={() => startEdit(row)}>Editar</button><button type="button" className="icon-button" aria-label={`Mais ações para ${row.name}`} aria-expanded={menuId === group.id} onClick={() => setMenuId(menuId === group.id ? '' : group.id)}>•••</button></div>{menuId === group.id && <div className="row-menu" role="menu"><button type="button" role="menuitem" onClick={() => startEdit(row)}>Editar produto</button><button type="button" role="menuitem" onClick={() => deactivate(row)} disabled={!row.active}>Desativar produto</button><button type="button" role="menuitem" className="danger" onClick={() => archive(row)}>Excluir produto</button></div>}</td></tr>; })}</tbody></table></div><Pagination page={page} pageCount={pageCount} onChange={setPage} totalLabel={`${visibleRows.length} ${visibleRows.length === 1 ? 'produto' : 'produtos'}`} /></>}
  </section>;
}
