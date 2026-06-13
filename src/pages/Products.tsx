import { useLiveQuery } from 'dexie-react-hooks';
import { db, isStockManaged, type Product, type Category, type ProductUnit, type PriceTier } from '@/lib/db';
import { useState, useRef, useEffect } from 'react';
import { Plus, Search, Edit2, Trash2, Package as PackageIcon, Camera, X, Copy, Infinity as InfinityIcon, ScanLine, Layers, Tags, MapPin } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { compressImage } from '@/lib/image-utils';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import BarcodeScanner from '@/components/BarcodeScanner';

export default function Produk() {
  const { currentUser, can } = useAuth();
  const canManage = can('manage_products');

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [scanTarget, setScanTarget] = useState<'sku' | 'barcode' | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [price, setPrice] = useState('');
  const [hpp, setHpp] = useState('');
  const [stock, setStock] = useState('');
  const [trackStock, setTrackStock] = useState(true);
  const [unit, setUnit] = useState('pcs');
  const [barcode, setBarcode] = useState('');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState<string | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Feature 1: Multi Unit
  const [productUnits, setProductUnits] = useState<Omit<ProductUnit, 'id' | 'productId' | 'createdAt'>[]>([]);
  const [activeTab, setActiveTab] = useState('basic');

  // Feature 2: Price Tiers
  const [priceTiers, setPriceTiers] = useState<Omit<PriceTier, 'id' | 'productId' | 'createdAt'>[]>([]);

  // Feature 7: Product Location
  const [rack, setRack] = useState('');
  const [shelf, setShelf] = useState('');
  const [warehouse, setWarehouse] = useState('');

  const products = useLiveQuery(() => db.products.where('isDeleted').equals(0).toArray());
  const categories = useLiveQuery(() => db.categories.where('isDeleted').equals(0).toArray());
  const units = useLiveQuery(() => db.units.where('isDeleted').equals(0).toArray());

  const unitOptions = (() => {
    if (!units) return ['pcs'];
    return units.map(u => u.name);
  })();

  const filtered = products?.filter(p => {
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.barcode && p.barcode.toLowerCase().includes(q))
    ) && (filterCategory === 'all' || p.categoryId === Number(filterCategory));
  });

  const openAdd = () => {
    setEditProduct(null);
    setName('');
    setSku('');
    setCategoryId('');
    setPrice('');
    setHpp('');
    setStock('');
    setTrackStock(true);
    setUnit('pcs');
    setBarcode('');
    setDescription('');
    setPhoto(undefined);
    setProductUnits([]);
    setPriceTiers([]);
    setRack('');
    setShelf('');
    setWarehouse('');
    setActiveTab('basic');
    setDialogOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditProduct(p);
    setName(p.name);
    setSku(p.sku);
    setCategoryId(p.categoryId.toString());
    setPrice(p.price.toString());
    setHpp(p.hpp.toString());
    setStock(p.stock.toString());
    setTrackStock(p.trackStock !== false);
    setUnit(p.unit);
    setBarcode(p.barcode ?? '');
    setDescription(p.description ?? '');
    setPhoto(p.photo);
    setRack(p.rack ?? '');
    setShelf(p.shelf ?? '');
    setWarehouse(p.warehouse ?? '');
    setActiveTab('basic');
    setDialogOpen(true);

    // Load existing product units
    if (p.id) {
      db.productUnits.where('productId').equals(p.id).toArray().then(units => {
        setProductUnits(units.map(u => ({
          unitName: u.unitName,
          conversionQty: u.conversionQty,
          price: u.price,
          isBase: u.isBase,
        })));
      });
      // Load existing price tiers
      db.priceTiers.where('productId').equals(p.id).toArray().then(tiers => {
        setPriceTiers(tiers.map(t => ({
          tierName: t.tierName,
          minQty: t.minQty,
          price: t.price,
        })));
      });
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImage(file);
      setPhoto(compressed);
    } catch {
      toast.error('Gagal memproses foto');
    }
  };

  const handleSave = async () => {
    if (!name.trim()) { toast.error('Nama produk harus diisi'); return; }
    if (!sku.trim()) { toast.error('SKU harus diisi'); return; }
    if (!categoryId) { toast.error('Pilih kategori'); return; }
    if (!price || isNaN(Number(price)) || Number(price) < 0) { toast.error('Harga jual tidak valid'); return; }
    if (!unit) { toast.error('Pilih satuan'); return; }

    const now = new Date();
    const userId = currentUser?.id;

    const data: Omit<Product, 'id'> = {
      name: name.trim(),
      sku: sku.trim(),
      categoryId: Number(categoryId),
      price: Number(price),
      hpp: Number(hpp) || 0,
      stock: Number(stock) || 0,
      trackStock,
      unit,
      barcode: barcode.trim() || undefined,
      description: description.trim() || undefined,
      photo,
      rack: rack.trim() || undefined,
      shelf: shelf.trim() || undefined,
      warehouse: warehouse.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      isDeleted: 0,
      deletedAt: null,
      createdBy: userId,
      updatedBy: userId,
    };

    try {
      if (editProduct) {
        data.createdAt = editProduct.createdAt;
        data.createdBy = editProduct.createdBy;
        data.updatedBy = userId;
        await db.products.update(editProduct.id!, data);
        // Save product units
        await saveProductUnits(editProduct.id!);
        // Save price tiers
        await savePriceTiers(editProduct.id!);
        toast.success('Produk diperbarui');
      } else {
        const id = await db.products.add(data);
        // Save product units
        await saveProductUnits(id as number);
        // Save price tiers
        await savePriceTiers(id as number);
        toast.success('Produk ditambahkan');
      }
      setDialogOpen(false);
    } catch (err: any) {
      if (err?.name === 'ConstraintError' || (err?.message && err.message.includes('SKU'))) {
        toast.error('SKU sudah digunakan. Gunakan SKU lain.');
      } else {
        toast.error('Gagal menyimpan produk');
      }
    }
  };

  const saveProductUnits = async (productId: number) => {
    // Remove existing units
    await db.productUnits.where('productId').equals(productId).delete();
    // Add new units (skip base unit - it's already in product.unit)
    for (const pu of productUnits) {
      if (pu.unitName && pu.conversionQty > 0) {
        await db.productUnits.add({
          productId,
          unitName: pu.unitName,
          conversionQty: pu.conversionQty,
          price: pu.price,
          isBase: pu.isBase,
          createdAt: new Date(),
        });
      }
    }
  };

  const savePriceTiers = async (productId: number) => {
    // Remove existing tiers
    await db.priceTiers.where('productId').equals(productId).delete();
    // Add new tiers
    for (const pt of priceTiers) {
      if (pt.tierName && pt.price > 0) {
        await db.priceTiers.add({
          productId,
          tierName: pt.tierName,
          minQty: pt.minQty,
          price: pt.price,
          createdAt: new Date(),
        });
      }
    }
  };

  const handleDelete = async () => {
    if (deleteId == null) return;
    await db.products.update(deleteId, { isDeleted: 1, deletedAt: new Date(), updatedBy: currentUser?.id });
    setDeleteId(null);
    toast.success('Produk dihapus');
  };

  const addProductUnit = () => {
    setProductUnits(prev => [...prev, { unitName: '', conversionQty: 1, price: 0, isBase: 0 }]);
  };

  const updateProductUnit = (index: number, field: keyof Omit<ProductUnit, 'id' | 'productId' | 'createdAt'>, value: any) => {
    setProductUnits(prev => prev.map((u, i) => i === index ? { ...u, [field]: value } : u));
  };

  const removeProductUnit = (index: number) => {
    setProductUnits(prev => prev.filter((_, i) => i !== index));
  };

  const addPriceTier = () => {
    setPriceTiers(prev => [...prev, { tierName: 'retail', minQty: 1, price: 0 }]);
  };

  const updatePriceTier = (index: number, field: keyof Omit<PriceTier, 'id' | 'productId' | 'createdAt'>, value: any) => {
    setPriceTiers(prev => prev.map((t, i) => i === index ? { ...t, [field]: value } : t));
  };

  const removePriceTier = (index: number) => {
    setPriceTiers(prev => prev.filter((_, i) => i !== index));
  };

  return (
    <div className="px-4 pt-6 pb-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">Produk</h1>
        {canManage && (
          <Button size="sm" onClick={openAdd} className="h-9 gap-1.5">
            <Plus className="w-4 h-4" /> Tambah
          </Button>
        )}
      </div>

      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Cari nama, SKU, atau barcode..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="h-10 pl-9 text-sm"
          />
        </div>
        <Select value={filterCategory} onValueChange={setFilterCategory}>
          <SelectTrigger className="w-32 h-10 text-xs">
            <SelectValue placeholder="Kategori" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua</SelectItem>
            {categories?.map(c => (
              <SelectItem key={c.id} value={c.id!.toString()}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered?.length === 0 ? (
        <div className="text-center py-16">
          <PackageIcon className="w-12 h-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-sm text-muted-foreground">Belum ada produk</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filtered?.map(p => (
            <Card key={p.id} className="border-0 shadow-sm">
              <CardContent className="p-3">
                <div className="flex gap-3">
                  {p.photo ? (
                    <img src={p.photo} alt={p.name} className="w-16 h-16 rounded-lg object-cover shrink-0" />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-muted flex items-center justify-center shrink-0">
                      <PackageIcon className="w-6 h-6 text-muted-foreground/50" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{p.name}</p>
                        <p className="text-xs text-muted-foreground">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}</p>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        {canManage && (
                          <>
                            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(p)}>
                              <Edit2 className="w-3.5 h-3.5" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => setDeleteId(p.id!)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      <span className="text-sm font-bold text-primary">Rp {p.price.toLocaleString('id-ID')}</span>
                      {isStockManaged(p) ? (
                        <Badge variant="outline" className="text-[10px] h-5">
                          stok: {p.stock} {p.unit}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px] h-5 text-muted-foreground">
                          <InfinityIcon className="w-3 h-3 mr-0.5" /> stok
                        </Badge>
                      )}
                      {p.hpp > 0 && (
                        <span className="text-[10px] text-muted-foreground">HPP: Rp {p.hpp.toLocaleString('id-ID')}</span>
                      )}
                    </div>
                    {/* Location badges */}
                    {(p.rack || p.shelf || p.warehouse) && (
                      <div className="flex gap-1 mt-1 flex-wrap">
                        <MapPin className="w-3 h-3 text-muted-foreground" />
                        {p.rack && <Badge variant="secondary" className="text-[10px] h-4 px-1.5">Rak: {p.rack}</Badge>}
                        {p.shelf && <Badge variant="secondary" className="text-[10px] h-4 px-1.5">Shelf: {p.shelf}</Badge>}
                        {p.warehouse && <Badge variant="secondary" className="text-[10px] h-4 px-1.5">{p.warehouse}</Badge>}
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-[95vw] rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editProduct ? 'Edit Produk' : 'Tambah Produk'}</DialogTitle>
          </DialogHeader>

          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="w-full grid grid-cols-3">
              <TabsTrigger value="basic" className="text-xs">Informasi</TabsTrigger>
              <TabsTrigger value="units" className="text-xs gap-1">
                <Layers className="w-3 h-3" /> Satuan
              </TabsTrigger>
              <TabsTrigger value="pricing" className="text-xs gap-1">
                <Tags className="w-3 h-3" /> Harga
              </TabsTrigger>
            </TabsList>

            <TabsContent value="basic" className="space-y-4 mt-4">
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs font-medium">Foto Produk</Label>
                <div className="flex gap-2 items-center">
                  {photo ? (
                    <div className="relative w-20 h-20 rounded-lg overflow-hidden">
                      <img src={photo} alt="Preview" className="w-full h-full object-cover" />
                      <Button type="button" variant="ghost" size="icon" className="absolute top-0 right-0 h-6 w-6 bg-background/80" onClick={() => setPhoto(undefined)}>
                        <X className="w-3 h-3" />
                      </Button>
                    </div>
                  ) : (
                    <div className="w-20 h-20 rounded-lg bg-muted flex items-center justify-center">
                      <PackageIcon className="w-6 h-6 text-muted-foreground/50" />
                    </div>
                  )}
                  <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => fileInputRef.current?.click()}>
                    <Camera className="w-4 h-4" /> Pilih Foto
                  </Button>
                  <input ref={fileInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoSelect} />
                </div>
              </div>

              <div className="flex gap-2">
                <div className="flex-1 space-y-1.5">
                  <Label className="text-xs font-medium">Nama Produk</Label>
                  <Input value={name} onChange={e => setName(e.target.value)} placeholder="Nama produk" className="h-10 text-sm" />
                </div>
                <div className="w-28 space-y-1.5">
                  <Label className="text-xs font-medium">SKU</Label>
                  <div className="flex gap-1">
                    <Input value={sku} onChange={e => setSku(e.target.value)} placeholder="SKU" className="h-10 text-sm" />
                    <Button type="button" variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => setScanTarget('sku')}>
                      <ScanLine className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Kategori</Label>
                <Select value={categoryId} onValueChange={setCategoryId}>
                  <SelectTrigger className="h-10 text-sm">
                    <SelectValue placeholder="Pilih kategori" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories?.map(c => (
                      <SelectItem key={c.id} value={c.id!.toString()}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Harga Jual</Label>
                  <Input type="number" min="0" value={price} onChange={e => setPrice(e.target.value)} placeholder="0" className="h-10 text-sm" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">HPP (Modal)</Label>
                  <Input type="number" min="0" value={hpp} onChange={e => setHpp(e.target.value)} placeholder="0" className="h-10 text-sm" />
                </div>
              </div>

              <div className={cn('space-y-1.5', !trackStock && 'col-span-2')}>
                <Label className="text-xs font-medium">Satuan</Label>
                <Select value={unit} onValueChange={setUnit}>
                  <SelectTrigger className="h-10 text-sm">
                    <SelectValue placeholder="Pilih satuan" />
                  </SelectTrigger>
                  <SelectContent>
                    {unitOptions.length === 0 ? (
                      <SelectItem value="pcs">pcs</SelectItem>
                    ) : (
                      unitOptions.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex gap-2">
                <div className="flex-1 space-y-1.5">
                  <Label className="text-xs font-medium">Stok</Label>
                  <Input type="number" min="0" value={stock} onChange={e => setStock(e.target.value)} placeholder="0" disabled={!trackStock} className="h-10 text-sm" />
                </div>
                <div className="flex items-end pb-2 gap-2">
                  <Label className="text-xs font-medium cursor-pointer" htmlFor="trackStock">Kelola Stok</Label>
                  <Switch id="trackStock" checked={trackStock} onCheckedChange={setTrackStock} />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Barcode</Label>
                <div className="flex gap-1">
                  <Input value={barcode} onChange={e => setBarcode(e.target.value)} placeholder="Barcode (opsional)" className="h-10 text-sm flex-1" />
                  <Button type="button" variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => setScanTarget('barcode')}>
                    <ScanLine className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Deskripsi</Label>
                <Textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Deskripsi produk (opsional)" className="text-sm min-h-[60px]" />
              </div>

              {/* Feature 7: Product Location */}
              <div className="space-y-2">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <MapPin className="w-3 h-3" /> Lokasi Penyimpanan
                </Label>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Rak</Label>
                    <Input value={rack} onChange={e => setRack(e.target.value)} placeholder="Rak A" className="h-9 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Shelf</Label>
                    <Input value={shelf} onChange={e => setShelf(e.target.value)} placeholder="Shelf 1" className="h-9 text-xs" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] text-muted-foreground">Gudang</Label>
                    <Input value={warehouse} onChange={e => setWarehouse(e.target.value)} placeholder="Gudang A" className="h-9 text-xs" />
                  </div>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="units" className="space-y-4 mt-4">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <Layers className="w-3 h-3" /> Satuan Alternatif
                </Label>
                <Button type="button" variant="outline" size="sm" className="h-8 gap-1 text-xs" onClick={addProductUnit}>
                  <Plus className="w-3 h-3" /> Tambah Satuan
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Satuan dasar: <strong>{unit || 'pcs'}</strong>. Tambahkan satuan lain seperti dus, renceng, pack, dll.
              </p>
              {productUnits.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">Belum ada satuan tambahan</p>
              ) : (
                <div className="space-y-2">
                  {productUnits.map((pu, i) => (
                    <Card key={i} className="border-0 shadow-sm bg-muted/30">
                      <CardContent className="p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">Satuan #{i + 1}</span>
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => removeProductUnit(i)}>
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Nama Satuan</Label>
                            <Input value={pu.unitName} onChange={e => updateProductUnit(i, 'unitName', e.target.value)} placeholder="dus" className="h-9 text-xs" />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">1 {pu.unitName || '...'} = ? {unit || 'pcs'}</Label>
                            <Input type="number" min="1" value={pu.conversionQty} onChange={e => updateProductUnit(i, 'conversionQty', Number(e.target.value))} placeholder="48" className="h-9 text-xs" />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Harga Jual</Label>
                            <Input type="number" min="0" value={pu.price} onChange={e => updateProductUnit(i, 'price', Number(e.target.value))} placeholder="Harga" className="h-9 text-xs" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="pricing" className="space-y-4 mt-4">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-medium flex items-center gap-1">
                  <Tags className="w-3 h-3" /> Harga Bertingkat (Tier)
                </Label>
                <Button type="button" variant="outline" size="sm" className="h-8 gap-1 text-xs" onClick={addPriceTier}>
                  <Plus className="w-3 h-3" /> Tambah Tier
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Atur harga khusus untuk pembelian dalam jumlah tertentu (grosir).
              </p>
              {priceTiers.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">Belum ada harga tier</p>
              ) : (
                <div className="space-y-2">
                  {priceTiers.map((pt, i) => (
                    <Card key={i} className="border-0 shadow-sm bg-muted/30">
                      <CardContent className="p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium">Tier #{i + 1}</span>
                          <Button type="button" variant="ghost" size="icon" className="h-6 w-6 text-destructive" onClick={() => removePriceTier(i)}>
                            <X className="w-3 h-3" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Tipe</Label>
                            <Select value={pt.tierName} onValueChange={v => updatePriceTier(i, 'tierName', v)}>
                              <SelectTrigger className="h-9 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="retail">Retail</SelectItem>
                                <SelectItem value="reseller">Reseller</SelectItem>
                                <SelectItem value="wholesale">Grosir</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Min. Qty</Label>
                            <Input type="number" min="1" value={pt.minQty} onChange={e => updatePriceTier(i, 'minQty', Number(e.target.value))} placeholder="10" className="h-9 text-xs" />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[10px] text-muted-foreground">Harga per {unit || 'pcs'}</Label>
                            <Input type="number" min="0" value={pt.price} onChange={e => updatePriceTier(i, 'price', Number(e.target.value))} placeholder="Harga" className="h-9 text-xs" />
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>

          <div className="flex gap-2 pt-2">
            <Button variant="outline" className="flex-1 h-11" onClick={() => setDialogOpen(false)}>Batal</Button>
            <Button className="flex-1 h-11" onClick={handleSave}>{editProduct ? 'Simpan' : 'Tambah'}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent className="max-w-[90vw] rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus produk?</AlertDialogTitle>
            <AlertDialogDescription>Produk akan diarsipkan dan tidak muncul di daftar.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground">Hapus</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <BarcodeScanner
        open={scanTarget != null}
        onClose={() => setScanTarget(null)}
        onScan={(value) => {
          if (scanTarget === 'sku') setSku(value);
          else setBarcode(value);
          setScanTarget(null);
        }}
      />
    </div>
  );
}
