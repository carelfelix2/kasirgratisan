import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Receivable, type ReceivablePayment } from '@/lib/db';
import { useState } from 'react';
import { DollarSign, Plus, Search, Filter, CheckCircle2, Clock, AlertTriangle, X } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { format } from 'date-fns';
import { id as localeId } from 'date-fns/locale';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import LockedPage from '@/components/LockedPage';
import { payReceivable } from '@/lib/wholesale';
import NumberInput from '@/components/NumberInput';

export default function ReceivablesPage() {
  const { currentUser, can } = useAuth();

  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');

  // Payment dialog
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [selectedReceivable, setSelectedReceivable] = useState<Receivable | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethodId, setPayMethodId] = useState('');
  const [payNotes, setPayNotes] = useState('');

  // Detail sheet
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailReceivable, setDetailReceivable] = useState<Receivable | null>(null);

  const receivables = useLiveQuery(() => db.receivables.orderBy('createdAt').reverse().toArray());
  const paymentMethods = useLiveQuery(() => db.paymentMethods.toArray());

  // Payments for detail view
  const detailPayments = useLiveQuery(
    async () => {
      if (!detailReceivable?.id) return [];
      return db.receivablePayments
        .where('receivableId')
        .equals(detailReceivable.id)
        .sortBy('paymentDate');
    },
    [detailReceivable?.id],
  );

  if (!can('manage_receivables')) {
    return <LockedPage title="Piutang" permissionLabel="Kelola Piutang" />;
  }

  const filtered = receivables?.filter(r => {
    const matchSearch = r.customerName.toLowerCase().includes(search.toLowerCase());
    const matchStatus = filterStatus === 'all' || r.status === filterStatus;
    return matchSearch && matchStatus;
  }) ?? [];

  const totalOutstanding = receivables?.reduce((sum, r) => sum + r.remainingAmount, 0) ?? 0;
  const overdueCount = receivables?.filter(r => r.status === 'active' && new Date(r.dueDate) < new Date()).length ?? 0;

  const statusBadge = (status: string) => {
    switch (status) {
      case 'paid': return <Badge variant="outline" className="bg-success/10 text-success border-success/20 text-[10px]"><CheckCircle2 className="w-3 h-3 mr-1" />Lunas</Badge>;
      case 'overdue': return <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20 text-[10px]"><AlertTriangle className="w-3 h-3 mr-1" />Overdue</Badge>;
      default: return <Badge variant="outline" className="bg-warning/10 text-warning border-warning/20 text-[10px]"><Clock className="w-3 h-3 mr-1" />Aktif</Badge>;
    }
  };

  const openPay = (r: Receivable) => {
    setSelectedReceivable(r);
    setPayAmount(r.remainingAmount.toString());
    setPayMethodId('');
    setPayNotes('');
    setPayDialogOpen(true);
  };

  const handlePay = async () => {
    if (!selectedReceivable?.id || !payAmount || !payMethodId) {
      toast.error('Lengkapi jumlah dan metode pembayaran');
      return;
    }
    const amount = Number(payAmount);
    if (amount <= 0 || amount > selectedReceivable.remainingAmount) {
      toast.error('Jumlah pembayaran tidak valid');
      return;
    }

    try {
      await payReceivable(
        selectedReceivable.id,
        amount,
        Number(payMethodId),
        payNotes.trim() || undefined,
        currentUser?.id,
      );
      toast.success(`Pembayaran Rp ${amount.toLocaleString('id-ID')} berhasil dicatat`);
      setPayDialogOpen(false);
    } catch (err) {
      toast.error('Gagal mencatat pembayaran');
    }
  };

  const openDetail = (r: Receivable) => {
    setDetailReceivable(r);
    setDetailOpen(true);
  };

  return (
    <div className="px-4 pt-6 pb-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <DollarSign className="w-5 h-5 text-primary" />
          Piutang
        </h1>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-2">
        <Card className="border-0 shadow-sm bg-primary/5">
          <CardContent className="p-3 text-center">
            <p className="text-xs text-muted-foreground">Total Piutang</p>
            <p className="text-lg font-bold text-primary">Rp {totalOutstanding.toLocaleString('id-ID')}</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm bg-destructive/5">
          <CardContent className="p-3 text-center">
            <p className="text-xs text-muted-foreground">Overdue</p>
            <p className="text-lg font-bold text-destructive">{overdueCount} tagihan</p>
          </CardContent>
        </Card>
      </div>

      {/* Search & Filter */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Cari pelanggan..."
            className="pl-9 h-10 text-sm"
          />
        </div>
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[110px] h-10 text-xs">
            <Filter className="w-3.5 h-3.5 mr-1" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua</SelectItem>
            <SelectItem value="active">Aktif</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="paid">Lunas</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <p className="text-xs text-muted-foreground">{filtered.length} tagihan</p>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="text-center py-12">
          <DollarSign className="w-12 h-12 mx-auto text-muted-foreground/30 mb-3" />
          <p className="text-sm text-muted-foreground">Belum ada piutang</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(r => (
            <Card key={r.id} className="border-0 shadow-sm cursor-pointer hover:shadow-md transition-shadow" onClick={() => openDetail(r)}>
              <CardContent className="p-3">
                <div className="flex items-start justify-between">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold truncate">{r.customerName}</h3>
                      {statusBadge(r.status)}
                    </div>
                    <div className="flex items-center gap-3 mt-1.5">
                      <span className="text-xs text-muted-foreground">
                        Jatuh tempo: {format(new Date(r.dueDate), 'dd MMM yyyy', { locale: localeId })}
                      </span>
                    </div>
                    {r.notes && <p className="text-xs text-muted-foreground mt-1 italic truncate">{r.notes}</p>}
                  </div>
                  <div className="text-right ml-3">
                    <p className="text-sm font-bold">Rp {r.remainingAmount.toLocaleString('id-ID')}</p>
                    <p className="text-[10px] text-muted-foreground">dari Rp {r.totalAmount.toLocaleString('id-ID')}</p>
                    {r.status !== 'paid' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs mt-1.5 gap-1"
                        onClick={e => { e.stopPropagation(); openPay(r); }}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Bayar
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Payment Dialog */}
      <Dialog open={payDialogOpen} onOpenChange={setPayDialogOpen}>
        <DialogContent className="max-w-[90vw] rounded-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <DollarSign className="w-4 h-4" />
              Catat Pembayaran Piutang
            </DialogTitle>
          </DialogHeader>
          {selectedReceivable && (
            <div className="space-y-4 mt-2">
              <div className="bg-muted/50 p-3 rounded-xl space-y-1">
                <p className="text-sm font-medium">{selectedReceivable.customerName}</p>
                <p className="text-xs text-muted-foreground">
                  Sisa: Rp {selectedReceivable.remainingAmount.toLocaleString('id-ID')}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Jumlah Pembayaran *</Label>
                <NumberInput value={payAmount} onChange={setPayAmount} placeholder="0" className="h-11" decimal />
              </div>
              <div className="space-y-1.5">
                <Label>Metode Pembayaran *</Label>
                <Select value={payMethodId} onValueChange={setPayMethodId}>
                  <SelectTrigger className="h-11">
                    <SelectValue placeholder="Pilih metode" />
                  </SelectTrigger>
                  <SelectContent>
                    {paymentMethods?.map(pm => (
                      <SelectItem key={pm.id} value={pm.id!.toString()}>{pm.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Catatan</Label>
                <Input value={payNotes} onChange={e => setPayNotes(e.target.value)} placeholder="Opsional" className="h-11" />
              </div>
              <Button className="w-full h-12 text-base font-semibold" onClick={handlePay}>
                Catat Pembayaran
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Detail Sheet */}
      <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
        <SheetContent side="bottom" className="h-[80vh] rounded-t-2xl max-w-lg md:max-w-xl mx-auto flex flex-col">
          <SheetHeader className="shrink-0 p-4 border-b border-border">
            <SheetTitle className="flex items-center gap-2">
              <DollarSign className="w-4 h-4" />
              Detail Piutang
            </SheetTitle>
          </SheetHeader>
          {detailReceivable && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{detailReceivable.customerName}</h3>
                  {statusBadge(detailReceivable.status)}
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Total Tagihan</p>
                    <p className="font-medium">Rp {detailReceivable.totalAmount.toLocaleString('id-ID')}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Sisa</p>
                    <p className="font-medium">Rp {detailReceivable.remainingAmount.toLocaleString('id-ID')}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Jatuh Tempo</p>
                    <p className="font-medium">{format(new Date(detailReceivable.dueDate), 'dd MMM yyyy', { locale: localeId })}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Dibuat</p>
                    <p className="font-medium">{format(new Date(detailReceivable.createdAt), 'dd MMM yyyy', { locale: localeId })}</p>
                  </div>
                </div>
                {detailReceivable.notes && (
                  <p className="text-sm text-muted-foreground italic">{detailReceivable.notes}</p>
                )}
              </div>

              <div className="border-t pt-4">
                <h4 className="text-sm font-semibold mb-3">Riwayat Pembayaran</h4>
                {(!detailPayments || detailPayments.length === 0) ? (
                  <p className="text-sm text-muted-foreground text-center py-4">Belum ada pembayaran</p>
                ) : (
                  <div className="space-y-2">
                    {detailPayments.map(p => (
                      <Card key={p.id} className="border-0 shadow-sm bg-muted/30">
                        <CardContent className="p-3 flex items-center justify-between">
                          <div>
                            <p className="text-sm font-medium">Rp {p.amount.toLocaleString('id-ID')}</p>
                            <p className="text-xs text-muted-foreground">
                              {format(new Date(p.paymentDate), 'dd MMM yyyy HH:mm', { locale: localeId })}
                            </p>
                            {p.notes && <p className="text-xs text-muted-foreground italic">{p.notes}</p>}
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>

              {detailReceivable.status !== 'paid' && (
                <Button className="w-full h-11 gap-2" onClick={() => { setDetailOpen(false); openPay(detailReceivable); }}>
                  <CheckCircle2 className="w-4 h-4" />
                  Catat Pembayaran
                </Button>
              )}
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
