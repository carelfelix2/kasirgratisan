import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db';
import { useEffect, useState } from 'react';
import { BarChart3, TrendingUp, ShoppingCart, Package, DollarSign, ArrowDown, ArrowUp, Minus, Wallet, CreditCard, Download, Users, Building2, CalendarDays, Archive, Percent, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { format, subDays, startOfDay, endOfDay } from 'date-fns';
import { useAuth } from '@/hooks/use-auth';
import LockedPage from '@/components/LockedPage';
import ExportReportDialog from '@/components/reports/ExportReportDialog';
import UserTypeModal from '@/components/UserTypeModal';
import { shouldShowUserTypeSurvey } from '@/lib/user-type';
import { getExpiringProducts } from '@/lib/wholesale';

export default function Laporan() {
  const { can } = useAuth();
  const [period, setPeriod] = useState<'daily' | '7' | '30'>('7');
  const [selectedDate, setSelectedDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [includeExpenses, setIncludeExpenses] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [surveyOpen, setSurveyOpen] = useState(false);
  const days = period === 'daily' ? 1 : Number(period);

  useEffect(() => {
    if (shouldShowUserTypeSurvey()) {
      const t = setTimeout(() => setSurveyOpen(true), 600);
      return () => clearTimeout(t);
    }
  }, []);

  const dateRange = (() => {
    if (period === 'daily') {
      const date = new Date(`${selectedDate}T00:00:00`);
      return { start: startOfDay(date), end: endOfDay(date) };
    }

    return { start: startOfDay(subDays(new Date(), days - 1)), end: endOfDay(new Date()) };
  })();

  const transactions = useLiveQuery(async () => {
    const all = await db.transactions.where('date').between(dateRange.start, dateRange.end, true, true).toArray();
    return all.filter(t => t.status !== 'open');
  }, [dateRange.start.getTime(), dateRange.end.getTime()]);

  const txItems = useLiveQuery(async () => {
    if (!transactions || transactions.length === 0) return [];
    const txIds = transactions.map(t => t.id!).filter(Boolean);
    return db.transactionItems.where('transactionId').anyOf(txIds).toArray();
  }, [transactions]);

  const expenses = useLiveQuery(async () => {
    const all = await db.expenses.where('date').between(dateRange.start, dateRange.end, true, true).toArray();
    return all.filter(e => e.isDeleted === 0);
  }, [dateRange.start.getTime(), dateRange.end.getTime()]);

  const expenseCategories = useLiveQuery(() =>
    db.expenseCategories.where('isDeleted').equals(0).toArray(),
  );

  const paymentMethods = useLiveQuery(() => db.paymentMethods.toArray());

  // Additional data for upgraded reports
  const customers = useLiveQuery(() => db.customers.where('isDeleted').equals(0).toArray());
  const receivables = useLiveQuery(() => db.receivables.toArray());
  const payables = useLiveQuery(() => db.payables.toArray());
  const [expiringProducts, setExpiringProducts] = useState<{ product: import('@/lib/db').Product; batch: import('@/lib/db').StockBatch }[]>([]);

  useEffect(() => {
    getExpiringProducts(30).then(setExpiringProducts);
  }, []);

  if (!can('view_reports')) {
    return <LockedPage title="Laporan" permissionLabel="Lihat Laporan & Profit" />;
  }

  const allItems = txItems ?? [];
  const totalSales = transactions?.reduce((s, t) => s + t.total, 0) ?? 0;
  const totalProfit = transactions?.reduce((s, t) => s + t.profit, 0) ?? 0;
  const txCount = transactions?.length ?? 0;
  const averageTransaction = txCount > 0 ? totalSales / txCount : 0;

  const totalRevenue = transactions?.reduce((s, t) => s + t.subtotal, 0) ?? 0;
  const totalDiscount = transactions?.reduce((s, t) => s + t.discountAmount, 0) ?? 0;
  const totalHpp = allItems.reduce((s, item) => s + item.hpp * item.quantity, 0);
  const netSales = totalRevenue - totalDiscount;
  const grossProfit = netSales - totalHpp;
  const marginPercent = netSales > 0 ? (grossProfit / netSales * 100) : 0;

  const totalExpenses = expenses?.reduce((s, e) => s + e.amount, 0) ?? 0;
  const appliedExpenses = includeExpenses ? totalExpenses : 0;
  const netProfit = grossProfit - appliedExpenses;
  const netMarginPercent = netSales > 0 ? (netProfit / netSales * 100) : 0;

  // Sales by customer type
  const salesByCustomerType: Record<string, { count: number; total: number; profit: number }> = {};
  transactions?.forEach(t => {
    const type = t.customerType || 'walk-in';
    if (!salesByCustomerType[type]) salesByCustomerType[type] = { count: 0, total: 0, profit: 0 };
    salesByCustomerType[type].count += 1;
    salesByCustomerType[type].total += t.total;
    salesByCustomerType[type].profit += t.profit;
  });

  // Wholesale vs Retail breakdown
  const wholesaleTx = transactions?.filter(t => t.customerType === 'wholesale' || t.customerType === 'reseller') ?? [];
  const retailTx = transactions?.filter(t => !t.customerType || t.customerType === 'walk-in' || t.customerType === 'retail') ?? [];
  const wholesaleSales = wholesaleTx.reduce((s, t) => s + t.total, 0);
  const retailSales = retailTx.reduce((s, t) => s + t.total, 0);
  const wholesaleCount = wholesaleTx.length;
  const retailCount = retailTx.length;

  // Receivables summary
  const totalReceivables = receivables?.reduce((s, r) => s + r.remainingAmount, 0) ?? 0;
  const overdueReceivables = receivables?.filter(r => r.status === 'active' && new Date(r.dueDate) < new Date()) ?? [];
  const totalOverdueReceivables = overdueReceivables.reduce((s, r) => s + r.remainingAmount, 0);

  // Payables summary
  const totalPayables = payables?.reduce((s, p) => s + p.remainingAmount, 0) ?? 0;
  const overduePayables = payables?.filter(p => p.status === 'active' && new Date(p.dueDate) < new Date()) ?? [];
  const totalOverduePayables = overduePayables.reduce((s, p) => s + p.remainingAmount, 0);

  const expenseByCategory: Record<string, { name: string; icon: string; color: string; amount: number }> = {};
  expenses?.forEach(e => {
    const cat = expenseCategories?.find(c => c.id === e.categoryId);
    const key = cat?.name ?? 'Tanpa kategori';
    if (!expenseByCategory[key]) {
      expenseByCategory[key] = {
        name: key,
        icon: cat?.icon ?? '📦',
        color: cat?.color ?? '#6B7280',
        amount: 0,
      };
    }
    expenseByCategory[key].amount += e.amount;
  });
  const topExpenseCategories = Object.values(expenseByCategory)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  const chartData = (() => {
    const map: Record<string, number> = {};

    if (period === 'daily') {
      map[format(new Date(`${selectedDate}T00:00:00`), 'dd/MM')] = 0;
    } else {
      for (let i = days - 1; i >= 0; i--) {
        const d = format(subDays(new Date(), i), 'dd/MM');
        map[d] = 0;
      }
    }

    transactions?.forEach(t => {
      const d = format(new Date(t.date), 'dd/MM');
      if (map[d] !== undefined) map[d] += t.total;
    });
    return Object.entries(map).map(([date, sales]) => ({ date, sales }));
  })();

  const productSales: Record<string, { name: string; qty: number; revenue: number; profit: number }> = {};
  allItems.forEach(item => {
    if (!productSales[item.productName]) productSales[item.productName] = { name: item.productName, qty: 0, revenue: 0, profit: 0 };
    productSales[item.productName].qty += item.quantity;
    productSales[item.productName].revenue += item.subtotal;
    productSales[item.productName].profit += (item.price - item.hpp) * item.quantity - item.discountAmount;
  });
  const topProducts = Object.values(productSales).sort((a, b) => b.qty - a.qty).slice(0, period === 'daily' ? 10 : 5);

  const paymentSummary: Record<number, { name: string; amount: number; count: number }> = {};
  transactions?.forEach(t => {
    const method = paymentMethods?.find(p => p.id === t.paymentMethodId);
    const key = t.paymentMethodId ?? 0;
    if (!paymentSummary[key]) paymentSummary[key] = { name: method?.name ?? 'Tanpa metode', amount: 0, count: 0 };
    paymentSummary[key].amount += t.total;
    paymentSummary[key].count += 1;
  });
  const paymentBreakdown = Object.values(paymentSummary).sort((a, b) => b.amount - a.amount);

  const rp = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;

  return (
    <div className="px-4 pt-6 pb-20 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-primary" />
          Laporan
        </h1>
        <Button size="sm" variant="outline" className="h-9 gap-1.5" onClick={() => setExportOpen(true)}>
          <Download className="w-4 h-4" /> Export
        </Button>
      </div>

      <ExportReportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        defaultStartMs={dateRange.start.getTime()}
        defaultEndMs={dateRange.end.getTime()}
      />

      <UserTypeModal open={surveyOpen} onClose={() => setSurveyOpen(false)} />

      <Tabs value={period} onValueChange={v => setPeriod(v as 'daily' | '7' | '30')}>
        <TabsList className="w-full">
          <TabsTrigger value="daily" className="flex-1">Harian</TabsTrigger>
          <TabsTrigger value="7" className="flex-1">7 Hari</TabsTrigger>
          <TabsTrigger value="30" className="flex-1">30 Hari</TabsTrigger>
        </TabsList>
      </Tabs>

      {period === 'daily' && (
        <Card className="border-0 shadow-sm">
          <CardContent className="p-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="report-date" className="text-xs">Tanggal Laporan</Label>
              <Input
                id="report-date"
                type="date"
                value={selectedDate}
                onChange={e => setSelectedDate(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg bg-muted/50 p-3">
              <div>
                <Label htmlFor="include-expenses" className="text-sm font-medium">Masukkan pengeluaran</Label>
                <p className="text-[10px] text-muted-foreground">Pengeluaran akan mengurangi laba bersih</p>
              </div>
              <Switch id="include-expenses" checked={includeExpenses} onCheckedChange={setIncludeExpenses} />
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-3 gap-2">
        <Card className="border-0 shadow-sm">
          <CardContent className="p-3 text-center">
            <ShoppingCart className="w-4 h-4 mx-auto text-primary mb-1" />
            <p className="text-lg font-bold">{txCount}</p>
            <p className="text-[10px] text-muted-foreground">Transaksi</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-3 text-center">
            <TrendingUp className="w-4 h-4 mx-auto text-success mb-1" />
            <p className="text-sm font-bold">{rp(totalSales)}</p>
            <p className="text-[10px] text-muted-foreground">Penjualan</p>
          </CardContent>
        </Card>
        <Card className="border-0 shadow-sm">
          <CardContent className="p-3 text-center">
            <TrendingUp className="w-4 h-4 mx-auto text-accent mb-1" />
            <p className="text-sm font-bold">{rp(totalProfit)}</p>
            <p className="text-[10px] text-muted-foreground">Profit</p>
          </CardContent>
        </Card>
      </div>

      {period === 'daily' && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <CreditCard className="w-4 h-4" />
              Total Penjualan Harian
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-[10px] text-muted-foreground">Total Omzet</p>
                <p className="text-sm font-bold">{rp(totalSales)}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-3">
                <p className="text-[10px] text-muted-foreground">Rata-rata Transaksi</p>
                <p className="text-sm font-bold">{rp(averageTransaction)}</p>
              </div>
            </div>
            <div className="space-y-2">
              {paymentBreakdown.length === 0 ? (
                <p className="text-xs text-muted-foreground py-2 text-center">Belum ada penjualan</p>
              ) : paymentBreakdown.map(method => (
                <div key={method.name} className="flex items-center justify-between text-sm">
                  <div>
                    <p className="font-medium">{method.name}</p>
                    <p className="text-[10px] text-muted-foreground">{method.count} transaksi</p>
                  </div>
                  <p className="font-bold">{rp(method.amount)}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <DollarSign className="w-4 h-4" />
            Laba Rugi{period === 'daily' ? ' Harian' : ''}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex justify-between items-center text-sm">
            <div className="flex items-center gap-2">
              <ArrowUp className="w-3.5 h-3.5 text-success" />
              <span>Pendapatan Kotor</span>
            </div>
            <span className="font-semibold">{rp(totalRevenue)}</span>
          </div>
          {totalDiscount > 0 && (
            <div className="flex justify-between items-center text-sm text-destructive">
              <div className="flex items-center gap-2">
                <Minus className="w-3.5 h-3.5" />
                <span>Diskon</span>
              </div>
              <span className="font-semibold">-{rp(totalDiscount)}</span>
            </div>
          )}
          <div className="flex justify-between items-center text-sm border-t pt-2">
            <span className="font-medium">Penjualan Bersih</span>
            <span className="font-bold">{rp(netSales)}</span>
          </div>
          <div className="flex justify-between items-center text-sm text-destructive">
            <div className="flex items-center gap-2">
              <ArrowDown className="w-3.5 h-3.5" />
              <span>HPP (Modal)</span>
            </div>
            <span className="font-semibold">-{rp(totalHpp)}</span>
          </div>
          <div className="flex justify-between items-center text-base border-t pt-2">
            <span className="font-bold">Laba Kotor</span>
            <span className={`font-bold ${grossProfit >= 0 ? 'text-success' : 'text-destructive'}`}>{rp(grossProfit)}</span>
          </div>
          <div className="flex justify-between items-center text-xs text-muted-foreground">
            <span>Margin Kotor</span>
            <span className="font-semibold">{marginPercent.toFixed(1)}%</span>
          </div>
          {totalExpenses > 0 && (
            <div className={`flex justify-between items-center text-sm ${includeExpenses ? 'text-warning' : 'text-muted-foreground'}`}>
              <div className="flex items-center gap-2">
                <Wallet className="w-3.5 h-3.5" />
                <span>Pengeluaran Operasional{!includeExpenses ? ' (tidak dihitung)' : ''}</span>
              </div>
              <span className="font-semibold">-{rp(totalExpenses)}</span>
            </div>
          )}
          <div className="flex justify-between items-center text-base border-t pt-2">
            <span className="font-bold">Laba Bersih</span>
            <span className={`font-bold ${netProfit >= 0 ? 'text-success' : 'text-destructive'}`}>{rp(netProfit)}</span>
          </div>
          <div className="flex justify-between items-center text-xs text-muted-foreground">
            <span>Margin Bersih</span>
            <span className="font-semibold">{netMarginPercent.toFixed(1)}%</span>
          </div>
        </CardContent>
      </Card>

      {topExpenseCategories.length > 0 && includeExpenses && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <Wallet className="w-4 h-4" />
              Pengeluaran per Kategori
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {topExpenseCategories.map(cat => {
                const percent = totalExpenses > 0 ? (cat.amount / totalExpenses) * 100 : 0;
                return (
                  <div key={cat.name}>
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded flex items-center justify-center text-sm" style={{ backgroundColor: cat.color + '20' }}>{cat.icon}</span>
                        <span className="text-sm">{cat.name}</span>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-bold">{rp(cat.amount)}</p>
                        <p className="text-[10px] text-muted-foreground">{percent.toFixed(0)}%</p>
                      </div>
                    </div>
                    <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                      <div className="h-full rounded-full transition-all" style={{ width: `${percent}%`, backgroundColor: cat.color }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {period !== 'daily' && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Tren Penjualan</CardTitle>
          </CardHeader>
          <CardContent className="pb-4">
            <ResponsiveContainer width="100%" height={180}>
              <BarChart data={chartData}>
                <XAxis dataKey="date" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis hide />
                <Tooltip formatter={(v: number) => [`Rp ${v.toLocaleString('id-ID')}`, 'Penjualan']} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Bar dataKey="sales" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Package className="w-4 h-4" />
            Produk Terlaris{period === 'daily' ? ' Harian' : ''}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {topProducts.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">Belum ada data penjualan</p>
          ) : (
            <div className="space-y-2">
              {topProducts.map((p, i) => (
                <div key={p.name} className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-primary/10 text-primary text-[10px] font-bold flex items-center justify-center">{i + 1}</span>
                    <span className="text-sm">{p.name}</span>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold">{rp(p.revenue)}</p>
                    <p className="text-[10px] text-muted-foreground">{p.qty} terjual · laba {rp(p.profit)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Profit per Product */}
      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <Percent className="w-4 h-4" />
            Profit per Produk
          </CardTitle>
        </CardHeader>
        <CardContent>
          {topProducts.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4 text-center">Belum ada data penjualan</p>
          ) : (
            <div className="space-y-2">
              {[...topProducts].sort((a, b) => b.profit - a.profit).slice(0, 10).map((p, i) => {
                const margin = p.revenue > 0 ? (p.profit / p.revenue) * 100 : 0;
                return (
                  <div key={p.name} className="flex items-center justify-between">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-5 h-5 rounded-full bg-success/10 text-success text-[10px] font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                      <span className="text-sm truncate">{p.name}</span>
                    </div>
                    <div className="text-right shrink-0 ml-2">
                      <p className="text-xs font-bold text-success">{rp(p.profit)}</p>
                      <p className="text-[10px] text-muted-foreground">{margin.toFixed(1)}% margin</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sales by Customer Type */}
      {Object.keys(salesByCustomerType).length > 0 && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <Users className="w-4 h-4" />
              Penjualan per Tipe Pelanggan
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {Object.entries(salesByCustomerType).map(([type, data]) => (
                <div key={type} className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium capitalize">{type === 'walk-in' ? 'Umum' : type}</p>
                    <p className="text-[10px] text-muted-foreground">{data.count} transaksi</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold">{rp(data.total)}</p>
                    <p className="text-[10px] text-muted-foreground">laba {rp(data.profit)}</p>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Wholesale vs Retail */}
      {(wholesaleCount > 0 || retailCount > 0) && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4" />
              Grosir vs Eceran
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-primary" />
                  <span className="text-sm">Eceran</span>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold">{rp(retailSales)}</p>
                  <p className="text-[10px] text-muted-foreground">{retailCount} transaksi</p>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-accent" />
                  <span className="text-sm">Grosir/Reseller</span>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold">{rp(wholesaleSales)}</p>
                  <p className="text-[10px] text-muted-foreground">{wholesaleCount} transaksi</p>
                </div>
              </div>
              {totalSales > 0 && (
                <div className="w-full h-2 bg-muted rounded-full overflow-hidden mt-2 flex">
                  <div className="h-full bg-primary transition-all" style={{ width: `${(retailSales / totalSales) * 100}%` }} />
                  <div className="h-full bg-accent transition-all" style={{ width: `${(wholesaleSales / totalSales) * 100}%` }} />
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Receivables & Payables Summary */}
      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm flex items-center gap-1.5">
            <DollarSign className="w-4 h-4" />
            Ringkasan Piutang & Hutang
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-3.5 h-3.5 text-primary" />
                <span className="text-sm">Total Piutang</span>
              </div>
              <span className="text-sm font-bold">{rp(totalReceivables)}</span>
            </div>
            {totalOverdueReceivables > 0 && (
              <div className="flex items-center justify-between text-destructive">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span className="text-sm">Piutang Overdue</span>
                </div>
                <span className="text-sm font-bold">{rp(totalOverdueReceivables)}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-3.5 h-3.5 text-destructive" />
                <span className="text-sm">Total Hutang</span>
              </div>
              <span className="text-sm font-bold">{rp(totalPayables)}</span>
            </div>
            {totalOverduePayables > 0 && (
              <div className="flex items-center justify-between text-warning">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span className="text-sm">Hutang Overdue</span>
                </div>
                <span className="text-sm font-bold">{rp(totalOverduePayables)}</span>
              </div>
            )}
            <div className="flex items-center justify-between border-t pt-2">
              <span className="text-sm font-medium">Net Position</span>
              <span className={`text-sm font-bold ${(totalReceivables - totalPayables) >= 0 ? 'text-success' : 'text-destructive'}`}>
                {rp(totalReceivables - totalPayables)}
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Expiring Products */}
      {expiringProducts.length > 0 && (
        <Card className="border-0 shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4 text-warning" />
              Produk Akan Kadaluarsa (30 hari)
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {expiringProducts.slice(0, 10).map(({ product, batch }) => (
                <div key={`${product.id}-${batch.id}`} className="flex items-center justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm truncate">{product.name}</p>
                    <p className="text-[10px] text-muted-foreground">
                      Batch: {batch.batchCode} | {batch.expiryDate ? format(new Date(batch.expiryDate), 'dd MMM yyyy') : 'Tidak ada'}
                    </p>
                  </div>
                  <span className="text-xs font-bold text-warning bg-warning/10 px-2 py-1 rounded-full shrink-0 ml-2">
                    {batch.quantity} {product.unit}
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
