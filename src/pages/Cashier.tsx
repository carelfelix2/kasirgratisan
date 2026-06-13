import { useLiveQuery } from 'dexie-react-hooks';
import { db, isStockManaged, type Product, type Category, type Transaction, type TransactionItemRecord, type ProductUnit } from '@/lib/db';
import { getProductUnits, getUnitPrice, getBestTierPrice, calculateEffectivePrice, formatQtyWithUnit } from '@/lib/wholesale';
import { useState, useRef, useEffect } from 'react';
import { Search, Plus, Minus, ShoppingCart, X, Percent, Tag, CreditCard, Banknote, Check, ScanBarcode, Package as PackageIcon, ClipboardList, Save, Pencil, User, Trash2, Barcode, FileText } from 'lucide-react';
import ReceiptDialog from '@/components/Receipt';
import BarcodeScanner from '@/components/BarcodeScanner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { useAuth } from '@/hooks/use-auth';
import CustomerPicker from '@/components/CustomerPicker';
import LockedPage from '@/components/LockedPage';
import { useLocation, useNavigate } from 'react-router-dom';

interface CartItem {
  product: Product;
  qty: number;
  selectedUnit: string;       // unit name (e.g. "pcs", "dus", "renceng")
  unitPrice: number;          // effective price per selected unit
  discountType: 'percentage' | 'nominal' | null;
  discountValue: number;
  notes?: string;
}

export default function Kasir() {
  const { currentUser, can } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [editingTxId, setEditingTxId] = useState<number | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [txDiscountType, setTxDiscountType] = useState<'percentage' | 'nominal' | null>(null);
  const [txDiscountValue, setTxDiscountValue] = useState('');
  const [discountDialogOpen, setDiscountDialogOpen] = useState(false);
  const [tempDiscountType, setTempDiscountType] = useState<'percentage' | 'nominal'>('nominal');
  const [tempDiscountValue, setTempDiscountValue] = useState('');
  // Item-level discount dialog state
  const [itemDiscountTargetId, setItemDiscountTargetId] = useState<number | null>(null);
  const [itemDiscountType, setItemDiscountType] = useState<'percentage' | 'nominal'>('nominal');
  const [itemDiscountValue, setItemDiscountValue] = useState('');
  const [paymentMethodId, setPaymentMethodId] = useState<string>('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [isQuickAdding, setIsQuickAdding] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [lastTransaction, setLastTransaction] = useState<Transaction | null>(null);
  const [lastTxItems, setLastTxItems] = useState<TransactionItemRecord[]>([]);
  const [customerName, setCustomerName] = useState('Walk-in Customer');
  const [customerId, setCustomerId] = useState<number | undefined>(undefined);
  const [remarks, setRemarks] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [openBillsOpen, setOpenBillsOpen] = useState(false);
  const [editingItemNotes, setEditingItemNotes] = useState<number | null>(null);
  const [tempItemNotes, setTempItemNotes] = useState('');
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelTargetTx, setCancelTargetTx] = useState<Transaction | null>(null);
  const [scanInput, setScanInput] = useState('');
  const scanInputRef = useRef<HTMLInputElement>(null);

  const products = useLiveQuery(() => db.products.where('isDeleted').equals(0).toArray());
  const categories = useLiveQuery(() => db.categories.where('isDeleted').equals(0).toArray());
  const paymentMethods = useLiveQuery(() => db.paymentMethods.toArray());
  const storeSettings = useLiveQuery(() => db.storeSettings.toCollection().first());
  const openBills = useLiveQuery(() => db.transactions.where('status').equals('open').reverse().sortBy('date'));
  const allUsers = useLiveQuery(() => db.users.toArray());
  const customers = useLiveQuery(() => db.customers.where('isDeleted').equals(0).toArray());

  // Permission gate — kept render-side (not redirect) so the bottom nav stays
  // intact. All hooks above run unconditionally; we just swap the rendered tree.
  const allowed = can('create_transaction');

  const cartProductIds = new Set(cart.map(c => c.product.id));

  const filtered = products?.filter(p => {
    const matchSearch = p.name.toLowerCase().includes(search.toLowerCase());
    const matchCategory = filterCategory === 'all' || p.categoryId === Number(filterCategory);
    const available = !isStockManaged(p) || p.stock > 0 || cartProductIds.has(p.id!);
    return matchSearch && matchCategory && available;
  }) ?? [];

  const doFullReset = () => {
    setCart([]);
    setEditingTxId(null);
    setTxDiscountType(null);
    setTxDiscountValue('');
    setPaymentMethodId('');
    setPaymentAmount('');
    setCustomerName('Walk-in Customer');
    setCustomerId(undefined);
    setRemarks('');
    setIsQuickAdding(false);
  };

  // === Cart Operations ===

  const addToCart = async (product: Product, unitName?: string) => {
    const effectiveUnit = unitName || product.unit;
    const effectivePrice = await getUnitPrice(product.id!, effectiveUnit, product);

    // Check tier pricing for customer type
    const customer = customers?.find(c => c.id === customerId);
    const tierResult = await getBestTierPrice(product.id!, 1, customer?.customerType);
    const finalPrice = tierResult.price > 0 ? tierResult.price : effectivePrice;

    setCart(prev => {
      const existing = prev.find(c => c.product.id === product.id && c.selectedUnit === effectiveUnit);
      if (existing) {
        if (isStockManaged(product) && existing.qty >= product.stock) {
          toast.error('Stok tidak cukup');
          return prev;
        }
        return prev.map(c => c.product.id === product.id && c.selectedUnit === effectiveUnit
          ? { ...c, qty: c.qty + 1 }
          : c
        );
      }
      return [...prev, {
        product,
        qty: 1,
        selectedUnit: effectiveUnit,
        unitPrice: finalPrice,
        discountType: null,
        discountValue: 0,
      }];
    });
  };

  const updateQty = (productId: number, delta: number) => {
    setCart(prev => prev.map(c => {
      if (c.product.id !== productId) return c;
      const newQty = c.qty + delta;
      if (newQty <= 0) return c;
      if (isStockManaged(c.product) && newQty > c.product.stock) { toast.error('Stok tidak cukup'); return c; }
      return { ...c, qty: newQty };
    }));
  };

  const removeFromCart = (productId: number) => {
    setCart(prev => prev.filter(c => c.product.id !== productId));
  };

  const updateItemNotes = (productId: number, notes: string) => {
    setCart(prev => prev.map(c => c.product.id === productId ? { ...c, notes: notes.trim() || undefined } : c));
  };

  const openItemDiscount = (item: CartItem) => {
    setItemDiscountTargetId(item.product.id!);
    if (item.discountType) {
      setItemDiscountType(item.discountType);
      setItemDiscountValue(String(item.discountValue));
    } else {
      setItemDiscountType('nominal');
      setItemDiscountValue('');
    }
  };

  const saveItemDiscount = () => {
    if (itemDiscountTargetId == null) return;
    const raw = Number(itemDiscountValue) || 0;
    setCart(prev => prev.map(c => {
      if (c.product.id !== itemDiscountTargetId) return c;
      if (raw <= 0) {
        return { ...c, discountType: null, discountValue: 0 };
      }
      const base = c.unitPrice * c.qty;
      const clamped = itemDiscountType === 'percentage'
        ? Math.min(100, raw)
        : Math.min(base, raw);
      return { ...c, discountType: itemDiscountType, discountValue: clamped };
    }));
    setItemDiscountTargetId(null);
  };

  const clearItemDiscount = () => {
    if (itemDiscountTargetId == null) return;
    setCart(prev => prev.map(c =>
      c.product.id === itemDiscountTargetId
        ? { ...c, discountType: null, discountValue: 0 }
        : c
    ));
    setItemDiscountTargetId(null);
  };

  const getItemDiscountAmount = (item: CartItem) => {
    const base = item.unitPrice * item.qty;
    if (item.discountType === 'percentage') {
      const pct = Math.min(100, Math.max(0, item.discountValue));
      return base * pct / 100;
    }
    if (item.discountType === 'nominal') {
      return Math.min(base, Math.max(0, item.discountValue));
    }
    return 0;
  };

  const getItemSubtotal = (item: CartItem) => {
    const base = item.unitPrice * item.qty;
    return Math.max(0, base - getItemDiscountAmount(item));
  };

  const subtotal = cart.reduce((sum, item) => sum + getItemSubtotal(item), 0);
  const txDiscountAmount = txDiscountType === 'percentage'
    ? subtotal * Math.min(100, Math.max(0, Number(txDiscountValue) || 0)) / 100
    : txDiscountType === 'nominal'
      ? Math.min(subtotal, Math.max(0, Number(txDiscountValue) || 0))
      : 0;
  const total = Math.max(0, subtotal - txDiscountAmount);
  const paidAmount = Number(paymentAmount) || 0;
  const change = paidAmount - total;
  const totalItemDiscount = cart.reduce((sum, item) => sum + getItemDiscountAmount(item), 0);
  const totalProfit = cart.reduce((sum, item) => sum + (item.unitPrice - item.product.hpp) * item.qty, 0) - totalItemDiscount - txDiscountAmount;
  const totalCogs = cart.reduce((sum, item) => sum + item.product.hpp * item.qty, 0);

  // === Open Bill Operations ===

  const saveOpenBill = async () => {
    if (cart.length === 0) { toast.error('Keranjang kosong'); return; }

    const now = new Date();

    if (editingTxId) {
      // Update existing open bill
      const oldItems = await db.transactionItems.where('transactionId').equals(editingTxId).toArray();

      await db.transactions.update(editingTxId, {
        subtotal,
        discountType: txDiscountType,
        discountValue: Number(txDiscountValue) || 0,
        discountAmount: txDiscountAmount,
        total,
        customerId,
        customerName: customerName.trim() || undefined,
        remarks: remarks.trim() || undefined,
        date: now,
      });
      await db.transactionItems.where('transactionId').equals(editingTxId).delete();
      const itemRecords: TransactionItemRecord[] = cart.map(c => ({
        transactionId: editingTxId,
        productId: c.product.id!,
        productName: `${c.product.name}${c.selectedUnit !== c.product.unit ? ` (${c.selectedUnit})` : ''}`,
        quantity: c.qty,
        price: c.unitPrice,
        hpp: c.product.hpp,
        discountType: c.discountType,
        discountValue: c.discountValue,
        discountAmount: getItemDiscountAmount(c),
        subtotal: getItemSubtotal(c),
        notes: c.notes,
      }));
      await db.transactionItems.bulkAdd(itemRecords);

      // Adjust stock deltas
      for (const cartItem of cart) {
        if (!isStockManaged(cartItem.product)) continue;
        const oldItem = oldItems.find(oi => oi.productId === cartItem.product.id);
        const oldQty = oldItem?.quantity ?? 0;
        const newQty = cartItem.qty;
        const delta = newQty - oldQty;
        if (delta !== 0) {
          await db.products.update(cartItem.product.id!, { stock: cartItem.product.stock - delta, updatedAt: new Date() });
        }
      }
      // Restore stock for removed items that were in old bill
      for (const oldItem of oldItems) {
        const stillInCart = cart.find(c => c.product.id === oldItem.productId);
        if (!stillInCart) {
          const product = await db.products.get(oldItem.productId);
          if (product && isStockManaged(product)) {
            await db.products.update(oldItem.productId, { stock: product.stock + oldItem.quantity });
          }
        }
      }

      const updatedTx = await db.transactions.get(editingTxId);
      toast.success(`Bill ${updatedTx?.receiptNumber} diperbarui!`);
    } else {
      const receiptNumber = `TX${Date.now()}`;

      const txData: Transaction = {
        subtotal,
        discountType: txDiscountType,
        discountValue: Number(txDiscountValue) || 0,
        discountAmount: txDiscountAmount,
        total,
        paymentMethodId: 0,
        paymentAmount: 0,
        change: 0,
        profit: 0,
        date: now,
        receiptNumber,
        status: 'open',
        customerId,
        customerName: customerName.trim() || undefined,
        remarks: remarks.trim() || undefined,
        openedAt: now,
        createdBy: currentUser?.id,
      };

      const txId = await db.transactions.add(txData);

      const itemRecords: TransactionItemRecord[] = cart.map(c => ({
        transactionId: txId as number,
        productId: c.product.id!,
        productName: `${c.product.name}${c.selectedUnit !== c.product.unit ? ` (${c.selectedUnit})` : ''}`,
        quantity: c.qty,
        price: c.unitPrice,
        hpp: c.product.hpp,
        discountType: c.discountType,
        discountValue: c.discountValue,
        discountAmount: getItemDiscountAmount(c),
        subtotal: getItemSubtotal(c),
        notes: c.notes,
      }));
      await db.transactionItems.bulkAdd(itemRecords);

      for (const item of cart) {
        if (!isStockManaged(item.product)) continue;
        await db.products.update(item.product.id!, { stock: item.product.stock - item.qty, updatedAt: new Date() });
      }

      toast.success(`Bill ${receiptNumber} disimpan!`);
    }

    doFullReset();
    setCartOpen(false);
  };

  const loadOpenBill = async (tx: Transaction) => {
    if (!tx.id) return;
    const items = await db.transactionItems.where('transactionId').equals(tx.id).toArray();
    const allProducts = await db.products.where('isDeleted').equals(0).toArray();

    const cartItems: CartItem[] = items.map(item => {
      const product = allProducts.find(p => p.id === item.productId);
      if (!product) throw new Error(`Produk "${item.productName}" tidak ditemukan`);
      return {
        product,
        qty: item.quantity,
        selectedUnit: product.unit,
        unitPrice: item.price,
        discountType: item.discountType as 'percentage' | 'nominal' | null,
        discountValue: item.discountValue,
        notes: item.notes,
      };
    });

    setCart(cartItems);
    setEditingTxId(tx.id);
    setTxDiscountType(tx.discountType);
    setTxDiscountValue(tx.discountType ? String(tx.discountValue) : '');
    setCustomerName(tx.customerName || '');
    setCustomerId(tx.customerId);
    setRemarks(tx.remarks || '');
    setOpenBillsOpen(false);
    setCartOpen(true);
  };

  const cancelOpenBill = async (tx: Transaction) => {
    if (!tx.id) return;
    const items = await db.transactionItems.where('transactionId').equals(tx.id).toArray();
    for (const item of items) {
      const product = await db.products.get(item.productId);
      if (product && isStockManaged(product)) {
        await db.products.update(item.productId, { stock: product.stock + item.quantity });
      }
    }
    await db.transactionItems.where('transactionId').equals(tx.id).delete();
    await db.transactions.delete(tx.id);
    toast.success(`Bill ${tx.receiptNumber} dibatalkan`);
    setCancelDialogOpen(false);
    setCancelTargetTx(null);
    if (editingTxId === tx.id) {
      doFullReset();
      setCartOpen(false);
    }
  };

  const handleCancelFromCart = () => {
    const tx = openBills?.find(b => b.id === editingTxId);
    if (tx) {
      setCancelTargetTx(tx);
      setCancelDialogOpen(true);
    }
  };

  const handleCancelFromList = (bill: Transaction) => {
    setCancelTargetTx(bill);
    setCancelDialogOpen(true);
  };

  // === Checkout ===

  const handleCheckout = async () => {
    if (!paymentMethodId || paidAmount < total) return;

    if (editingTxId) {
      // Update existing open bill → paid
      const oldItems = await db.transactionItems.where('transactionId').equals(editingTxId).toArray();

      await db.transactions.update(editingTxId, {
        status: 'completed',
        subtotal,
        discountType: txDiscountType,
        discountValue: Number(txDiscountValue) || 0,
        discountAmount: txDiscountAmount,
        total,
        paymentMethodId: Number(paymentMethodId),
        paymentAmount: paidAmount,
        change,
        profit: totalProfit,
        customerId,
        customerName: customerName.trim() || undefined,
        remarks: remarks.trim() || undefined,
        closedAt: new Date(),
      });

      await db.transactionItems.where('transactionId').equals(editingTxId).delete();
      const itemRecords: TransactionItemRecord[] = cart.map(c => ({
        transactionId: editingTxId,
        productId: c.product.id!,
        productName: `${c.product.name}${c.selectedUnit !== c.product.unit ? ` (${c.selectedUnit})` : ''}`,
        quantity: c.qty,
        price: c.unitPrice,
        hpp: c.product.hpp,
        discountType: c.discountType,
        discountValue: c.discountValue,
        discountAmount: getItemDiscountAmount(c),
        subtotal: getItemSubtotal(c),
        notes: c.notes,
      }));
      await db.transactionItems.bulkAdd(itemRecords);

      // Adjust stock deltas (same as saveOpenBill)
      for (const cartItem of cart) {
        if (!isStockManaged(cartItem.product)) continue;
        const oldItem = oldItems.find(oi => oi.productId === cartItem.product.id);
        const oldQty = oldItem?.quantity ?? 0;
        const newQty = cartItem.qty;
        const delta = newQty - oldQty;
        if (delta !== 0) {
          await db.products.update(cartItem.product.id!, { stock: cartItem.product.stock - delta, updatedAt: new Date() });
        }
      }
      for (const oldItem of oldItems) {
        const stillInCart = cart.find(c => c.product.id === oldItem.productId);
        if (!stillInCart) {
          const product = await db.products.get(oldItem.productId);
          if (product && isStockManaged(product)) {
            await db.products.update(oldItem.productId, { stock: product.stock + oldItem.quantity });
          }
        }
      }

      const updatedTx = await db.transactions.get(editingTxId);
      toast.success(`Transaksi berhasil! ${updatedTx?.receiptNumber}`);
      setLastTransaction(updatedTx || null);
      setLastTxItems(itemRecords);
      setReceiptOpen(true);
    } else {
      const receiptNumber = `TX${Date.now()}`;

      const txData: Transaction = {
        subtotal,
        discountType: txDiscountType,
        discountValue: Number(txDiscountValue) || 0,
        discountAmount: txDiscountAmount,
        total,
        paymentMethodId: Number(paymentMethodId),
        paymentAmount: paidAmount,
        change,
        profit: totalProfit,
        date: new Date(),
        receiptNumber,
        status: 'completed',
        customerId,
        customerName: customerName.trim() || undefined,
        remarks: remarks.trim() || undefined,
        createdBy: currentUser?.id,
      };

      const txId = await db.transactions.add(txData);

      const itemRecords: TransactionItemRecord[] = cart.map(c => ({
        transactionId: txId as number,
        productId: c.product.id!,
        productName: `${c.product.name}${c.selectedUnit !== c.product.unit ? ` (${c.selectedUnit})` : ''}`,
        quantity: c.qty,
        price: c.unitPrice,
        hpp: c.product.hpp,
        discountType: c.discountType,
        discountValue: c.discountValue,
        discountAmount: getItemDiscountAmount(c),
        subtotal: getItemSubtotal(c),
        notes: c.notes,
      }));
      await db.transactionItems.bulkAdd(itemRecords);

      for (const item of cart) {
        if (!isStockManaged(item.product)) continue;
        await db.products.update(item.product.id!, { stock: item.product.stock - item.qty, updatedAt: new Date() });
      }

      toast.success(`Transaksi berhasil! ${receiptNumber}`);
      setLastTransaction({ ...txData, id: txId as number });
      setLastTxItems(itemRecords);
      setReceiptOpen(true);
    }

    doFullReset();
    setCheckoutOpen(false);
    setCartOpen(false);
  };

  const cartCount = cart.reduce((s, c) => s + c.qty, 0);
  const openBillsCount = openBills?.length ?? 0;

  const handleScan = (barcode: string) => {
    setScannerOpen(false);
    const product = products?.find(p => p.sku === barcode || p.barcode === barcode);
    if (product) {
      if (isStockManaged(product) && product.stock <= 0) {
        toast.error(`Stok ${product.name} habis`);
        return;
      }
      addToCart(product);
      toast.success(`Ditambahkan: ${product.name}`);
    } else {
      toast.error(`Produk dengan SKU/Barcode "${barcode}" tidak ditemukan`);
    }
  };

  const handleScanKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && scanInput.trim()) {
      const code = scanInput.trim();
      setScanInput('');
      const product = products?.find(p => p.sku === code || p.barcode === code);
      if (product) {
        if (isStockManaged(product) && product.stock <= 0) {
          toast.error(`Stok ${product.name} habis`);
          return;
        }
        addToCart(product);
        toast.success(`Ditambahkan: ${product.name}`);
      } else {
        toast.error(`Produk dengan SKU/Barcode "${code}" tidak ditemukan`);
      }
    }
  };

  // Auto-focus scan input after it clears
  useEffect(() => {
    if (scanInput === '' && scanInputRef.current) {
      scanInputRef.current.focus();
    }
  }, [scanInput]);

  // Open the Open Bills sheet when navigated here from the dashboard
  useEffect(() => {
    if ((location.state as { openBills?: boolean } | null)?.openBills) {
      setOpenBillsOpen(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location, navigate]);

  const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

  // After all hooks: if user can't create transactions, render the locked
  // placeholder instead of the kasir UI. Bottom nav stays visible.
  if (!allowed) {
    return <LockedPage title="Kasir" permissionLabel="Buat Transaksi" />;
  }

  return (
    <div className="px-4 pt-6 pb-4 h-[calc(100vh-4rem)]">
      <div className="flex flex-col md:flex-row gap-0 md:gap-4 h-full">
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Header */}
      <div className="flex items-center justify-between mb-4 pt-1">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <ShoppingCart className="w-5 h-5 text-primary" />
          Kasir
          {editingTxId && (
            <Badge variant="secondary" className="text-[10px] font-normal">
              Editing Bill
            </Badge>
          )}
        </h1>
        <Button
          variant="ghost"
          size="sm"
          className="h-9 gap-1.5 text-xs relative"
          onClick={() => setOpenBillsOpen(true)}
        >
          <ClipboardList className="w-4 h-4" />
          Pending Bill{openBillsCount > 0 && ` (${openBillsCount})`}
        </Button>
      </div>

      {/* Search */}
      <div className="flex gap-2 mb-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Cari produk..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9 h-10" />
        </div>
        <Button variant="outline" size="icon" className="h-10 w-10 shrink-0" onClick={() => setScannerOpen(true)}>
          <ScanBarcode className="w-5 h-5" />
        </Button>
      </div>

      {/* SKU / Barcode scan input */}
      <div className="flex gap-2 mb-3">
        <div className="relative flex-1">
          <Barcode className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            ref={scanInputRef}
            placeholder="Scan / ketik SKU atau Barcode lalu Enter..."
            value={scanInput}
            onChange={e => setScanInput(e.target.value)}
            onKeyDown={handleScanKeyDown}
            className="pl-9 h-10 text-sm"
          />
        </div>
      </div>

      {/* Category chips */}
      <div className="flex gap-2 overflow-x-auto scrollbar-hide mb-3 pb-1 pr-4" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x' }}>
        <button onClick={() => setFilterCategory('all')} className={cn('shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors', filterCategory === 'all' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
          Semua
        </button>
        {categories?.map(c => (
          <button key={c.id} onClick={() => setFilterCategory(c.id!.toString())} className={cn('shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors', filterCategory === c.id!.toString() ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
            {c.icon} {c.name}
          </button>
        ))}
      </div>

      {/* Product Grid */}
      <div className="flex-1 overflow-y-auto scrollbar-hide">
        {filtered.length === 0 ? (
          <div className="text-center py-12">
            <p className="text-sm text-muted-foreground">
              {products && products.length > 0
                ? 'Semua produk stoknya habis. Tambah stok dulu di menu Stok Masuk.'
                : 'Belum ada produk. Tambah produk dulu di menu Produk.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
            {filtered.map(p => (
              <ProductCard
                key={p.id}
                product={p}
                onAdd={addToCart}
              />
            ))}
          </div>
        )}
        </div>
      </div>

      {/* Desktop Cart Panel */}
      <div className="hidden md:flex md:w-80 lg:w-96 flex-col overflow-hidden bg-card rounded-xl border border-border shrink-0">
        <div className="p-4 border-b border-border shrink-0">
          <h3 className="text-base font-bold flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-primary" />
            Keranjang ({cartCount} item)
            {editingTxId && <span className="text-xs font-normal text-muted-foreground">— edit</span>}
          </h3>
        </div>
        {cart.length === 0 ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <p className="text-sm text-muted-foreground">Keranjang kosong</p>
          </div>
        ) : (
          <div className="flex flex-col flex-1 overflow-hidden">
            <div className="flex-1 overflow-y-auto space-y-3 p-4">
              {cart.map(item => (
                <div key={item.product.id} className="bg-muted/50 p-3 rounded-xl space-y-1.5">
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold truncate">{item.product.name}</p>
                      <p className="text-xs text-muted-foreground">Rp {item.unitPrice.toLocaleString('id-ID')}/{item.selectedUnit} × {item.qty}</p>
                      {item.discountType && getItemDiscountAmount(item) > 0 && (
                        <p className="text-[10px] text-destructive">
                          Diskon: {item.discountType === 'percentage' ? `${item.discountValue}%` : rp(item.discountValue)} (-{rp(getItemDiscountAmount(item))})
                        </p>
                      )}
                      <p className="text-sm font-bold text-primary">{rp(getItemSubtotal(item))}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="icon" className="h-8 w-8 rounded-full" onClick={() => item.qty === 1 ? removeFromCart(item.product.id!) : updateQty(item.product.id!, -1)}>
                        {item.qty === 1 ? <X className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
                      </Button>
                      <input
                        key={item.qty}
                        type="number"
                        inputMode="numeric"
                        defaultValue={item.qty}
                        onBlur={e => {
                          const val = parseInt(e.target.value);
                          if (!isNaN(val) && val >= 1) {
                            if (isStockManaged(item.product) && val > item.product.stock) {
                              toast.error(`Stok tidak cukup, maksimal ${item.product.stock}`);
                              e.target.value = String(item.product.stock);
                              setCart(prev => prev.map(c => c.product.id === item.product.id ? { ...c, qty: item.product.stock } : c));
                            } else {
                              setCart(prev => prev.map(c => c.product.id === item.product.id ? { ...c, qty: val } : c));
                            }
                          } else {
                            e.target.value = String(item.qty);
                          }
                        }}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        className="w-10 h-8 text-center text-sm font-bold bg-transparent border border-input rounded-md focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <Button variant="outline" size="icon" className="h-8 w-8 rounded-full" onClick={() => updateQty(item.product.id!, 1)}>
                        <Plus className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {item.notes ? (
                      <button
                        className="flex items-center gap-1 text-[10px] text-accent bg-accent/10 px-2 py-0.5 rounded-full"
                        onClick={() => { setEditingItemNotes(item.product.id!); setTempItemNotes(item.notes || ''); }}
                      >
                        <Pencil className="w-2.5 h-2.5" />
                        {item.notes}
                      </button>
                    ) : (
                      <button
                        className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                        onClick={() => { setEditingItemNotes(item.product.id!); setTempItemNotes(''); }}
                      >
                        <Pencil className="w-2.5 h-2.5" />
                        Tambah catatan
                      </button>
                    )}
                    {item.discountType ? (
                      <button
                        className="flex items-center gap-1 text-[10px] text-destructive bg-destructive/10 px-2 py-0.5 rounded-full"
                        onClick={() => openItemDiscount(item)}
                      >
                        <Tag className="w-2.5 h-2.5" />
                        Ubah diskon
                      </button>
                    ) : (
                      <button
                        className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                        onClick={() => openItemDiscount(item)}
                      >
                        <Tag className="w-2.5 h-2.5" />
                        Tambah diskon
                      </button>
                    )}
                  </div>
                  {editingItemNotes === item.product.id && (
                    <div className="flex gap-2 items-center">
                      <Input
                        autoFocus
                        value={tempItemNotes}
                        onChange={e => setTempItemNotes(e.target.value)}
                        placeholder="Contoh: catatan item..."
                        className="h-8 text-xs"
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            updateItemNotes(item.product.id!, tempItemNotes);
                            setEditingItemNotes(null);
                          }
                          if (e.key === 'Escape') {
                            setEditingItemNotes(null);
                          }
                        }}
                        onBlur={() => {
                          updateItemNotes(item.product.id!, tempItemNotes);
                          setEditingItemNotes(null);
                        }}
                      />
                      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setEditingItemNotes(null)}>
                        <X className="w-3 h-3" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Cart Summary with Profit Estimate */}
            <div className="shrink-0 border-t border-border p-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-semibold">{rp(subtotal)}</span>
              </div>
              {totalCogs > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">HPP</span>
                  <span className="font-semibold text-muted-foreground">{rp(totalCogs)}</span>
                </div>
              )}
              {totalCogs > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Estimasi Laba</span>
                  <span className="font-semibold text-green-600">{rp(totalProfit)}</span>
                </div>
              )}
              {txDiscountType && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Diskon Transaksi</span>
                  <span className="font-semibold text-destructive">-{rp(txDiscountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold border-t border-border pt-2">
                <span>Total</span>
                <span className="text-primary">{rp(total)}</span>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="shrink-0 border-t border-border p-4 space-y-2">
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1 gap-1.5 text-xs" onClick={() => setDiscountDialogOpen(true)}>
                  <Percent className="w-3.5 h-3.5" />
                  Diskon
                </Button>
                {editingTxId && (
                  <Button variant="outline" size="sm" className="flex-1 gap-1.5 text-xs text-destructive border-destructive/50 hover:bg-destructive/10" onClick={handleCancelFromCart}>
                    <Trash2 className="w-3.5 h-3.5" />
                    Batal
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" className="flex-1 gap-1.5 text-xs" onClick={saveOpenBill}>
                  <Save className="w-3.5 h-3.5" />
                  {editingTxId ? 'Simpan Bill' : 'Pending Bill'}
                </Button>
                <Button size="sm" className="flex-1 gap-1.5 text-xs" onClick={() => setCheckoutOpen(true)} disabled={cart.length === 0}>
                  <Check className="w-3.5 h-3.5" />
                  Bayar
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Cart FAB */}
      {cart.length > 0 && (
        <div className="md:hidden fixed bottom-20 left-1/2 -translate-x-1/2 z-40">
          <Button
            className="h-12 px-6 gap-2 shadow-lg rounded-full"
            onClick={() => setCartOpen(true)}
          >
            <ShoppingCart className="w-5 h-5" />
            <span className="font-bold">{cartCount} item</span>
            <span className="text-sm opacity-90">— {rp(total)}</span>
          </Button>
        </div>
      )}

      {/* Mobile Cart Sheet */}
      <Sheet open={cartOpen} onOpenChange={setCartOpen}>
        <SheetContent side="bottom" className="h-[85vh] rounded-t-2xl max-w-lg md:max-w-xl mx-auto flex flex-col p-0">
          <SheetHeader className="shrink-0 p-4 border-b border-border">
            <SheetTitle className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-primary" />
              Keranjang ({cartCount} item)
              {editingTxId && <span className="text-xs font-normal text-muted-foreground">— edit</span>}
            </SheetTitle>
          </SheetHeader>
          {cart.length === 0 ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <p className="text-sm text-muted-foreground">Keranjang kosong</p>
            </div>
          ) : (
            <div className="flex flex-col flex-1 overflow-hidden">
              <div className="flex-1 overflow-y-auto space-y-3 p-4">
                {cart.map(item => (
                  <div key={item.product.id} className="bg-muted/50 p-3 rounded-xl space-y-1.5">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate">{item.product.name}</p>
                        <p className="text-xs text-muted-foreground">Rp {item.unitPrice.toLocaleString('id-ID')}/{item.selectedUnit} × {item.qty}</p>
                        {item.discountType && getItemDiscountAmount(item) > 0 && (
                          <p className="text-[10px] text-destructive">
                            Diskon: {item.discountType === 'percentage' ? `${item.discountValue}%` : rp(item.discountValue)} (-{rp(getItemDiscountAmount(item))})
                          </p>
                        )}
                        <p className="text-sm font-bold text-primary">{rp(getItemSubtotal(item))}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="icon" className="h-8 w-8 rounded-full" onClick={() => item.qty === 1 ? removeFromCart(item.product.id!) : updateQty(item.product.id!, -1)}>
                          {item.qty === 1 ? <X className="w-3 h-3" /> : <Minus className="w-3 h-3" />}
                        </Button>
                        <input
                          key={item.qty}
                          type="number"
                          inputMode="numeric"
                          defaultValue={item.qty}
                          onBlur={e => {
                            const val = parseInt(e.target.value);
                            if (!isNaN(val) && val >= 1) {
                              if (isStockManaged(item.product) && val > item.product.stock) {
                                toast.error(`Stok tidak cukup, maksimal ${item.product.stock}`);
                                e.target.value = String(item.product.stock);
                                setCart(prev => prev.map(c => c.product.id === item.product.id ? { ...c, qty: item.product.stock } : c));
                              } else {
                                setCart(prev => prev.map(c => c.product.id === item.product.id ? { ...c, qty: val } : c));
                              }
                            } else {
                              e.target.value = String(item.qty);
                            }
                          }}
                          onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                          className="w-10 h-8 text-center text-sm font-bold bg-transparent border border-input rounded-md focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <Button variant="outline" size="icon" className="h-8 w-8 rounded-full" onClick={() => updateQty(item.product.id!, 1)}>
                          <Plus className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {item.notes ? (
                        <button
                          className="flex items-center gap-1 text-[10px] text-accent bg-accent/10 px-2 py-0.5 rounded-full"
                          onClick={() => { setEditingItemNotes(item.product.id!); setTempItemNotes(item.notes || ''); }}
                        >
                          <Pencil className="w-2.5 h-2.5" />
                          {item.notes}
                        </button>
                      ) : (
                        <button
                          className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                          onClick={() => { setEditingItemNotes(item.product.id!); setTempItemNotes(''); }}
                        >
                          <Pencil className="w-2.5 h-2.5" />
                          Tambah catatan
                        </button>
                      )}
                      {item.discountType ? (
                        <button
                          className="flex items-center gap-1 text-[10px] text-destructive bg-destructive/10 px-2 py-0.5 rounded-full"
                          onClick={() => openItemDiscount(item)}
                        >
                          <Tag className="w-2.5 h-2.5" />
                          Ubah diskon
                        </button>
                      ) : (
                        <button
                          className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-primary transition-colors"
                          onClick={() => openItemDiscount(item)}
                        >
                          <Tag className="w-2.5 h-2.5" />
                          Tambah diskon
                        </button>
                      )}
                    </div>
                    {editingItemNotes === item.product.id && (
                      <div className="flex gap-2 items-center">
                        <Input
                          autoFocus
                          value={tempItemNotes}
                          onChange={e => setTempItemNotes(e.target.value)}
                          placeholder="Contoh: catatan item..."
                          className="h-8 text-xs"
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              updateItemNotes(item.product.id!, tempItemNotes);
                              setEditingItemNotes(null);
                            }
                            if (e.key === 'Escape') {
                              setEditingItemNotes(null);
                            }
                          }}
                          onBlur={() => {
                            updateItemNotes(item.product.id!, tempItemNotes);
                            setEditingItemNotes(null);
                          }}
                        />
                        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setEditingItemNotes(null)}>
                          <X className="w-3 h-3" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Mobile Cart Summary with Profit Estimate */}
              <div className="shrink-0 border-t border-border p-4 space-y-2 bg-card">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-semibold">{rp(subtotal)}</span>
                </div>
                {totalCogs > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">HPP</span>
                    <span className="font-semibold text-muted-foreground">{rp(totalCogs)}</span>
                  </div>
                )}
                {totalCogs > 0 && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Estimasi Laba</span>
                    <span className="font-semibold text-green-600">{rp(totalProfit)}</span>
                  </div>
                )}
                {txDiscountType && (
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Diskon Transaksi</span>
                    <span className="font-semibold text-destructive">-{rp(txDiscountAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-bold border-t border-border pt-2">
                  <span>Total</span>
                  <span className="text-primary">{rp(total)}</span>
                </div>
              </div>

              {/* Mobile Action Buttons */}
              <div className="shrink-0 border-t border-border p-4 space-y-2 bg-card">
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="flex-1 gap-1.5 text-xs" onClick={() => setDiscountDialogOpen(true)}>
                    <Percent className="w-3.5 h-3.5" />
                    Diskon
                  </Button>
                  {editingTxId && (
                    <Button variant="outline" size="sm" className="flex-1 gap-1.5 text-xs text-destructive border-destructive/50 hover:bg-destructive/10" onClick={handleCancelFromCart}>
                      <Trash2 className="w-3.5 h-3.5" />
                      Batal
                    </Button>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" className="flex-1 gap-1.5 text-xs" onClick={saveOpenBill}>
                    <Save className="w-3.5 h-3.5" />
                    {editingTxId ? 'Simpan Bill' : 'Pending Bill'}
                  </Button>
                  <Button size="sm" className="flex-1 gap-1.5 text-xs" onClick={() => setCheckoutOpen(true)} disabled={cart.length === 0}>
                    <Check className="w-3.5 h-3.5" />
                    Bayar
                  </Button>
                </div>
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* Checkout Dialog */}
      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <DialogContent className="max-w-[95vw] rounded-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-primary" />
              Pembayaran
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Customer */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Pelanggan</label>
              <CustomerPicker
                customers={customers ?? []}
                value={customerName}
                customerId={customerId}
                onChange={(name, id) => { setCustomerName(name); setCustomerId(id); }}
              />
            </div>

            {/* Notes */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                <FileText className="w-3 h-3" />
                Catatan
              </label>
              <Input
                value={remarks}
                onChange={e => setRemarks(e.target.value)}
                placeholder="Catatan transaksi (opsional)..."
                className="h-10"
              />
            </div>

            {/* Summary */}
            <div className="bg-muted/50 rounded-xl p-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{rp(subtotal)}</span>
              </div>
              {totalCogs > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">HPP</span>
                  <span className="text-muted-foreground">{rp(totalCogs)}</span>
                </div>
              )}
              {totalCogs > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Estimasi Laba</span>
                  <span className="text-green-600">{rp(totalProfit)}</span>
                </div>
              )}
              {txDiscountType && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Diskon Transaksi</span>
                  <span className="text-destructive">-{rp(txDiscountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold border-t border-border pt-2">
                <span>Total</span>
                <span className="text-primary">{rp(total)}</span>
              </div>
            </div>

            {/* Payment Method */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Metode Pembayaran</label>
              <Select value={paymentMethodId} onValueChange={setPaymentMethodId}>
                <SelectTrigger className="h-11">
                  <SelectValue placeholder="Pilih metode pembayaran" />
                </SelectTrigger>
                <SelectContent>
                  {paymentMethods?.map(pm => (
                    <SelectItem key={pm.id} value={String(pm.id)}>
                      {pm.icon} {pm.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Payment Amount */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Jumlah Dibayar</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-semibold">Rp</span>
                <Input
                  type="number"
                  inputMode="numeric"
                  value={paymentAmount}
                  onChange={e => setPaymentAmount(e.target.value)}
                  placeholder="0"
                  className="pl-10 h-11 text-lg font-bold"
                />
              </div>
            </div>

            {/* Quick Amount Buttons */}
            <div className="flex gap-2 flex-wrap">
              {[5000, 10000, 20000, 50000, 100000].map(amount => (
                <Button
                  key={amount}
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => setPaymentAmount(String(amount))}
                >
                  Rp {amount.toLocaleString('id-ID')}
                </Button>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="text-xs"
                onClick={() => setPaymentAmount(String(Math.ceil(total / 1000) * 1000))}
              >
                Pas ({rp(Math.ceil(total / 1000) * 1000)})
              </Button>
            </div>

            {/* Change Display */}
            {paidAmount >= total && paymentMethodId && (
              <div className="bg-green-50 dark:bg-green-950/30 rounded-xl p-4 text-center">
                <p className="text-xs text-muted-foreground">Kembalian</p>
                <p className="text-2xl font-bold text-green-600">{rp(change)}</p>
              </div>
            )}

            {/* Pay Button */}
            <Button
              className="w-full h-12 gap-2 text-base"
              disabled={!paymentMethodId || paidAmount < total}
              onClick={handleCheckout}
            >
              <Check className="w-5 h-5" />
              Bayar {rp(total)}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Transaction Discount Dialog */}
      <Dialog open={discountDialogOpen} onOpenChange={setDiscountDialogOpen}>
        <DialogContent className="max-w-[90vw] rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Percent className="w-4 h-4 text-primary" />
              Diskon Transaksi
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Button
                variant={tempDiscountType === 'nominal' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setTempDiscountType('nominal')}
              >
                <Banknote className="w-4 h-4 mr-1" />
                Nominal (Rp)
              </Button>
              <Button
                variant={tempDiscountType === 'percentage' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setTempDiscountType('percentage')}
              >
                <Percent className="w-4 h-4 mr-1" />
                Persen (%)
              </Button>
            </div>
            <div className="relative">
              {tempDiscountType === 'nominal' && (
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-semibold">Rp</span>
              )}
              <Input
                type="number"
                inputMode="numeric"
                value={tempDiscountValue}
                onChange={e => setTempDiscountValue(e.target.value)}
                placeholder={tempDiscountType === 'nominal' ? '0' : '0%'}
                className={cn('h-11 text-lg font-bold', tempDiscountType === 'nominal' && 'pl-10')}
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => {
                  setDiscountDialogOpen(false);
                }}
              >
                Batal
              </Button>
              <Button
                className="flex-1"
                onClick={() => {
                  setTxDiscountType(tempDiscountType);
                  setTxDiscountValue(tempDiscountValue);
                  setDiscountDialogOpen(false);
                }}
              >
                Terapkan
              </Button>
            </div>
            {txDiscountType && (
              <Button
                variant="ghost"
                size="sm"
                className="w-full text-destructive text-xs"
                onClick={() => {
                  setTxDiscountType(null);
                  setTxDiscountValue('');
                  setDiscountDialogOpen(false);
                }}
              >
                Hapus diskon
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Item Discount Dialog */}
      <Dialog open={itemDiscountTargetId != null} onOpenChange={(open) => { if (!open) setItemDiscountTargetId(null); }}>
        <DialogContent className="max-w-[90vw] rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-primary" />
              Diskon Item
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex gap-2">
              <Button
                variant={itemDiscountType === 'nominal' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setItemDiscountType('nominal')}
              >
                <Banknote className="w-4 h-4 mr-1" />
                Nominal (Rp)
              </Button>
              <Button
                variant={itemDiscountType === 'percentage' ? 'default' : 'outline'}
                size="sm"
                className="flex-1"
                onClick={() => setItemDiscountType('percentage')}
              >
                <Percent className="w-4 h-4 mr-1" />
                Persen (%)
              </Button>
            </div>
            <div className="relative">
              {itemDiscountType === 'nominal' && (
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground font-semibold">Rp</span>
              )}
              <Input
                type="number"
                inputMode="numeric"
                value={itemDiscountValue}
                onChange={e => setItemDiscountValue(e.target.value)}
                placeholder={itemDiscountType === 'nominal' ? '0' : '0%'}
                className={cn('h-11 text-lg font-bold', itemDiscountType === 'nominal' && 'pl-10')}
              />
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setItemDiscountTargetId(null)}
              >
                Batal
              </Button>
              <Button
                className="flex-1"
                onClick={saveItemDiscount}
              >
                Terapkan
              </Button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="w-full text-destructive text-xs"
              onClick={clearItemDiscount}
            >
              Hapus diskon item
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Receipt Dialog */}
      {lastTransaction && (
        <ReceiptDialog
          open={receiptOpen}
          onClose={() => { setReceiptOpen(false); setLastTransaction(null); setLastTxItems([]); }}
          transaction={lastTransaction}
          items={lastTxItems}
          storeSettings={storeSettings ?? undefined}
          paymentMethodName={paymentMethods?.find(pm => pm.id === lastTransaction.paymentMethodId)?.name ?? ''}
          cashierName={allUsers?.find(u => u.id === lastTransaction.createdBy)?.name ?? currentUser?.name ?? ''}
        />
      )}

      {/* Barcode Scanner Dialog */}
      <BarcodeScanner
        open={scannerOpen}
        onScan={handleScan}
        onClose={() => setScannerOpen(false)}
      />

      {/* Cancel Bill Dialog */}
      <AlertDialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <AlertDialogContent className="max-w-[90vw] rounded-xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Batalkan Bill?</AlertDialogTitle>
            <AlertDialogDescription>
              Bill {cancelTargetTx?.receiptNumber} akan dibatalkan dan stok akan dikembalikan. Tindakan ini tidak dapat dibatalkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Tutup</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive hover:bg-destructive/90" onClick={() => cancelTargetTx && cancelOpenBill(cancelTargetTx)}>
              Ya, batalkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Open Bills Sheet */}
      <Sheet open={openBillsOpen} onOpenChange={setOpenBillsOpen}>
        <SheetContent side="bottom" className="h-[80vh] rounded-t-2xl max-w-lg md:max-w-xl mx-auto flex flex-col p-0">
          <SheetHeader className="shrink-0 p-4 border-b border-border">
            <SheetTitle className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-primary" />
              Pending Bills
              {openBillsCount > 0 && <span className="text-xs font-normal text-muted-foreground">({openBillsCount})</span>}
            </SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {(!openBills || openBills.length === 0) ? (
              <div className="text-center py-12">
                <p className="text-sm text-muted-foreground">Tidak ada pending bill</p>
              </div>
            ) : (
              openBills.map(bill => (
                <Card key={bill.id} className="border-0 shadow-sm">
                  <CardContent className="p-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold">{bill.receiptNumber}</p>
                      <p className="text-xs text-muted-foreground">
                        {bill.date ? format(new Date(bill.date), 'dd MMM yyyy HH:mm', { locale: localeId }) : '-'}
                      </p>
                      {bill.customerName && (
                        <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                          <User className="w-3 h-3" />
                          {bill.customerName}
                        </p>
                      )}
                      <p className="text-sm font-bold text-primary mt-1">{rp(bill.total)}</p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button variant="outline" size="sm" className="h-8 text-xs gap-1" onClick={() => loadOpenBill(bill)}>
                        <Pencil className="w-3 h-3" />
                        Edit
                      </Button>
                      <Button variant="outline" size="sm" className="h-8 text-xs gap-1 text-destructive border-destructive/50 hover:bg-destructive/10" onClick={() => handleCancelFromList(bill)}>
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  </div>
  );
}

// ============================================================
// Product Card with Unit Selection
// ============================================================
function ProductCard({ product, onAdd }: { product: Product; onAdd: (product: Product, unit?: string) => Promise<void> }) {
  const [unitDialogOpen, setUnitDialogOpen] = useState(false);
  const [productUnits, setProductUnits] = useState<ProductUnit[]>([]);

  const handleClick = async () => {
    // Check if product has alternative units
    const units = await getProductUnits(product.id!);
    if (units.length > 0) {
      setProductUnits(units);
      setUnitDialogOpen(true);
    } else {
      onAdd(product);
    }
  };

  const handleAddWithUnit = (unitName?: string) => {
    setUnitDialogOpen(false);
    onAdd(product, unitName);
  };

  return (
    <>
      <Card className="border-0 shadow-sm cursor-pointer hover:shadow-md transition-shadow active:scale-[0.98]" onClick={handleClick}>
        <CardContent className="p-0">
          <div className="w-full aspect-square bg-muted rounded-t-lg overflow-hidden flex items-center justify-center">
            {product.photo ? (
              <img src={product.photo} alt={product.name} className="w-full h-full object-cover" />
            ) : (
              <PackageIcon className="w-8 h-8 text-muted-foreground/30" />
            )}
          </div>
          <div className="p-2.5">
            <h3 className="text-xs font-semibold truncate">{product.name}</h3>
            <p className="text-sm font-bold text-primary mt-0.5">Rp {product.price.toLocaleString('id-ID')}/{product.unit}</p>
            {product.description && (
              <p className="text-[10px] text-muted-foreground mt-0.5 truncate" title={product.description}>
                {product.description}
              </p>
            )}
            {isStockManaged(product) ? (
              <p className="text-[10px] text-muted-foreground mt-0.5">Stok: {product.stock} {product.unit}</p>
            ) : (
              <p className="text-[10px] text-primary mt-0.5">Selalu tersedia</p>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog open={unitDialogOpen} onOpenChange={setUnitDialogOpen}>
        <DialogContent className="max-w-[85vw] rounded-xl">
          <DialogHeader>
            <DialogTitle className="text-sm">{product.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">Pilih satuan:</p>
            <Button
              variant="outline"
              className="w-full justify-between h-12"
              onClick={() => handleAddWithUnit(product.unit)}
            >
              <span>{product.unit}</span>
              <span className="text-primary font-semibold">Rp {product.price.toLocaleString('id-ID')}</span>
            </Button>
            {productUnits.map(pu => (
              <Button
                key={pu.unitName}
                variant="outline"
                className="w-full justify-between h-12"
                onClick={() => handleAddWithUnit(pu.unitName)}
              >
                <span>{pu.unitName} <span className="text-[10px] text-muted-foreground">(1 {pu.unitName} = {pu.conversionQty} {product.unit})</span></span>
                <span className="text-primary font-semibold">Rp {(pu.price || product.price).toLocaleString('id-ID')}</span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
