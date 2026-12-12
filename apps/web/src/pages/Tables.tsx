import React, { useState, useEffect } from 'react';
import { Table } from '@restaurant/types';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';
import { Clock, Plus, X, Settings, Trash2 } from 'lucide-react';
import { api } from '../utils/api';
import { useBranchStore } from '../store/branchStore';
import { toast, confirmDialog } from '../utils/feedback';

export default function Tables() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { selectedBranchId } = useBranchStore();
  const isAllBranches = selectedBranchId === 'all';
  const [tables, setTables] = useState<Table[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isDownloading, setIsDownloading] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newTable, setNewTable] = useState({ number: '', capacity: 2 });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingTable, setEditingTable] = useState<Table | null>(null);
  const [branches, setBranches] = useState<{_id: string, name: string}[]>([]);

  const handleDownloadQRs = async () => {
    if (!user?.restaurantId) return;
    try {
      setIsDownloading(true);
      const response = await api.get(`/qr/download/restaurant/${user.restaurantId}`, {
        responseType: 'blob'
      });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Table_QRs_${user.restaurantId}.pdf`);
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Failed to download PDF', error);
      toast.error('Failed to download QR PDF. Please ensure you have the correct permissions.');
    } finally {
      setIsDownloading(false);
    }
  };

  const handleAddTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTable.number) return;
    try {
      setIsSubmitting(true);
      await api.post('/tables', { ...newTable, branchId: selectedBranchId });
      setIsAddModalOpen(false);
      setNewTable({ number: '', capacity: 2 });

      const branchQuery = selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const res = await api.get(`/tables${branchQuery}`);
      setTables(res.data);
    } catch (err) {
      console.error(err);
      toast.error('Failed to add table');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTable || !editingTable.number) return;
    try {
      setIsSubmitting(true);
      await api.put(`/tables/${(editingTable as any)._id || editingTable.id}`, {
        number: editingTable.number,
        capacity: editingTable.capacity,
        branchId: editingTable.branchId
      });
      setEditingTable(null);

      const branchQuery = selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const res = await api.get(`/tables${branchQuery}`);
      setTables(res.data);
    } catch (err) {
      console.error(err);
      toast.error('Failed to update table');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteTable = async () => {
    if (!editingTable) return;
    const ok = await confirmDialog(`Are you sure you want to delete ${editingTable.number}?`, {
      title: 'Delete Table',
      confirmText: 'Delete',
      destructive: true,
    });
    if (!ok) return;
    try {
      setIsSubmitting(true);
      await api.delete(`/tables/${(editingTable as any)._id || editingTable.id}`);
      setEditingTable(null);

      const branchQuery = selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
      const res = await api.get(`/tables${branchQuery}`);
      setTables(res.data);
      toast.success('Table deleted');
    } catch (err) {
      console.error(err);
      toast.error('Failed to delete table');
    } finally {
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    const fetchTables = async () => {
      try {
        const branchQuery = selectedBranchId && selectedBranchId !== 'all' ? `?branchId=${selectedBranchId}` : '';
        const res = await api.get(`/tables${branchQuery}`);
        setTables(res.data);
      } catch (err) {
        console.error('Failed to fetch tables', err);
      }
    };
    
    const fetchBranches = async () => {
      try {
        const res = await api.get('/branches');
        setBranches(res.data);
      } catch (err) {
        console.error('Failed to fetch branches', err);
      }
    };

    fetchTables();
    fetchBranches();

    const timer = setInterval(() => setCurrentTime(new Date()), 60000); // update every minute for time seated
    return () => clearInterval(timer);
  }, [selectedBranchId]);

  const handleTableClick = (table: Table) => {
    navigate(`/order/${(table as any)._id || table.id}`);
  };

  const formatTurnTime = (seatedAt?: Date | string) => {
    if (!seatedAt) return '';
    const seatedDate = seatedAt instanceof Date ? seatedAt : new Date(seatedAt);
    if (isNaN(seatedDate.getTime())) return '';
    const diffMins = Math.floor((currentTime.getTime() - seatedDate.getTime()) / 60000);
    const hrs = Math.floor(diffMins / 60);
    const mins = diffMins % 60;
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  };

  return (
    <div className="h-full flex flex-col">
      <div className="mb-6 flex justify-between items-center flex-wrap gap-3">
        <h1 className="text-2xl font-bold text-maroon">Floor Plan</h1>
        <div className="flex gap-3 items-center flex-wrap">
          <div className="flex items-center gap-2"><div className="w-3 h-3 bg-green-500 rounded-full"></div><span className="text-sm">Available</span></div>
          <div className="flex items-center gap-2"><div className="w-3 h-3 bg-red-500 rounded-full"></div><span className="text-sm">Occupied</span></div>
          <div className="flex items-center gap-2"><div className="w-3 h-3 bg-yellow-500 rounded-full"></div><span className="text-sm">Reserved</span></div>

          <button
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            title={isAllBranches ? "Select a specific branch to add tables" : ""}
            className={`flex items-center gap-2 text-white px-4 py-2 rounded-lg font-semibold transition shadow ${isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-opacity-90'}`}
          >
            <Plus size={16} /> Add Table
          </button>

          <button
            onClick={handleDownloadQRs}
            disabled={isDownloading || tables.length === 0}
            className={`flex items-center gap-2 bg-saffron text-white px-4 py-2 rounded-lg font-semibold transition ${(isDownloading || tables.length === 0) ? 'opacity-40 cursor-not-allowed' : 'hover:bg-orange-600'}`}
          >
            {isDownloading ? 'Downloading...' : 'Download QR Codes'}
          </button>
        </div>
      </div>

      {tables.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center bg-white rounded-2xl border border-dashed border-gray-300 p-12">
          <div className="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center mb-4">
            <Plus className="text-gray-400 w-10 h-10" />
          </div>
          <h3 className="text-xl font-bold text-gray-800 mb-1">No tables yet</h3>
          <p className="text-gray-500 text-sm mb-6">Add your restaurant tables to get started with orders and QR codes.</p>
          <button
            onClick={() => setIsAddModalOpen(true)}
            disabled={isAllBranches}
            title={isAllBranches ? "Select a specific branch to add tables" : ""}
            className={`text-white px-6 py-2 rounded-lg font-semibold transition inline-flex items-center gap-2 shadow ${isAllBranches ? 'bg-gray-400 cursor-not-allowed' : 'bg-maroon hover:bg-opacity-90'}`}
          >
            <Plus size={16} /> Add First Table
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {tables.map(table => (
            <div
              key={table.id}
              onClick={() => handleTableClick(table)}
              className={`cursor-pointer rounded-2xl p-4 flex flex-col items-center justify-center aspect-square transition-all duration-150 hover:-translate-y-0.5 hover:shadow-apple-card relative group border ${
                table.status === 'AVAILABLE'
                  ? 'bg-white border-emerald-500/30 shadow-apple-sm'
                  : table.status === 'OCCUPIED'
                  ? 'bg-rose-50/60 border-rose-400/40 shadow-apple-sm'
                  : 'bg-amber-50/60 border-amber-400/40 shadow-apple-sm'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full absolute top-3 left-3 ${
                  table.status === 'AVAILABLE'
                    ? 'bg-emerald-500'
                    : table.status === 'OCCUPIED'
                    ? 'bg-rose-500 animate-pulse'
                    : 'bg-amber-500'
                }`}
              />
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setEditingTable(table); }}
                className="absolute top-2 right-2 p-1.5 text-gray-400 hover:text-[#1D1D1F] bg-white/90 rounded-full opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus:opacity-100 transition-opacity z-10 shadow-apple-sm border border-black/[0.06]"
                aria-label={`Settings for Table ${table.number}`}
              >
                <Settings size={15} />
              </button>
              <span className="text-[28px] font-semibold tracking-tight text-[#1D1D1F] tabular-nums mb-1">
                {table.number}
              </span>
              <span className="text-xs text-gray-400 font-medium mb-2 tabular-nums">
                {table.capacity} Seats
              </span>
              {table.status === 'OCCUPIED' && table.seatedAt && (
                <div className="mt-auto flex items-center text-rose-700 bg-rose-100/80 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tabular-nums">
                  <Clock size={11} className="mr-1" />
                  {formatTurnTime(table.seatedAt)}
                </div>
              )}
              {table.status === 'RESERVED' && (
                <div className="mt-auto text-amber-700 bg-amber-100/80 px-2.5 py-0.5 rounded-full text-[11px] font-semibold">
                  Reserved
                </div>
              )}
              {table.status === 'AVAILABLE' && (
                <div className="mt-auto text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full text-[11px] font-semibold">
                  Available
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Add Table Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-5 border-b pb-3">
              <h2 className="text-xl font-bold text-gray-900">Add New Table</h2>
              <button type="button" onClick={() => setIsAddModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddTable} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Table Number / Name</label>
                <input
                  required
                  autoFocus
                  type="text"
                  placeholder="e.g. T1, Table 5, Terrace-1"
                  value={newTable.number}
                  onChange={e => setNewTable({ ...newTable, number: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-saffron"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Seating Capacity</label>
                <input
                  required
                  type="number"
                  min="1"
                  max="50"
                  value={newTable.capacity}
                  onChange={e => setNewTable({ ...newTable, capacity: parseInt(e.target.value) })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-saffron"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setIsAddModalOpen(false)} className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg font-semibold hover:bg-gray-50 transition">
                  Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="flex-1 bg-maroon text-white py-2.5 rounded-lg font-bold hover:bg-opacity-90 transition disabled:opacity-50 shadow">
                  {isSubmitting ? 'Saving...' : 'Add Table'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Table Modal */}
      {editingTable && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-md shadow-2xl">
            <div className="flex justify-between items-center mb-5 border-b pb-3">
              <h2 className="text-xl font-bold text-gray-900">Edit Table Settings</h2>
              <button type="button" onClick={() => setEditingTable(null)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleUpdateTable} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Table Number / Name</label>
                <input
                  required
                  type="text"
                  value={editingTable.number}
                  onChange={e => setEditingTable({ ...editingTable, number: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-saffron"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Seating Capacity</label>
                <input
                  required
                  type="number"
                  min="1"
                  max="50"
                  value={editingTable.capacity}
                  onChange={e => setEditingTable({ ...editingTable, capacity: parseInt(e.target.value) })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-saffron"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Assigned Branch</label>
                <select
                  required
                  value={editingTable.branchId || ''}
                  onChange={e => setEditingTable({ ...editingTable, branchId: e.target.value })}
                  className="w-full border border-gray-300 rounded-lg p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-saffron"
                >
                  <option value="" disabled>Select Branch</option>
                  {branches.map(b => (
                    <option key={b._id} value={b._id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div className="flex justify-between items-center pt-2">
                <button
                  type="button"
                  onClick={handleDeleteTable}
                  disabled={isSubmitting}
                  className="flex items-center gap-1 text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg font-semibold transition"
                >
                  <Trash2 size={16} /> Delete
                </button>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditingTable(null)} className="border border-gray-300 text-gray-700 px-4 py-2 rounded-lg font-semibold hover:bg-gray-50 transition">
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className="bg-maroon text-white px-6 py-2 rounded-lg font-bold hover:bg-opacity-90 transition disabled:opacity-50 shadow">
                    {isSubmitting ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
