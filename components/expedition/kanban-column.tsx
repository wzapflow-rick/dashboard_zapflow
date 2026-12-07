import React from 'react';
import { cn } from '@/lib/utils';
import { OrderCard } from './order-card';

interface KanbanColumnProps {
    col: { id: string; title: string; color: string };
    columnOrders: any[];
    onOpenPrintModal: (order: any) => void;
    onMoveOrder: (orderId: number, currentStatus: string) => void;
    onDriverAssigned?: (orderId: number, driverId: number | null) => void;
    onRegisterCustomer: (order: any) => void;
    onOpenDetails: (order: any) => void;
    onCheckPix?: (orderId: number) => Promise<void>;
    onCancelOrder?: (orderId: number) => void;
    onEditOrder?: (order: any) => void;
    selectedOrderId?: number | null;
    onSelectOrder?: (orderId: number | null) => void;
}

export function KanbanColumn({ col, columnOrders, onOpenPrintModal, onMoveOrder, onRegisterCustomer, onOpenDetails, onDriverAssigned, onCheckPix, onCancelOrder, onEditOrder, selectedOrderId, onSelectOrder }: KanbanColumnProps) {
    return (
        <section
            className="flex h-full min-h-0 w-80 min-w-80 shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-100/50 dark:border-zinc-800/60 dark:bg-zinc-800/50"
            aria-labelledby={`kanban-column-${col.id}`}
        >
            <div className={cn(
                "flex shrink-0 items-center justify-between rounded-t-xl border-b p-4",
                col.color === 'red' ? "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/30" :
                    col.color === 'amber' ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30" :
                        col.color === 'blue' ? "border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/30" :
                            col.color === 'orange' ? "border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/30" :
                                "border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/30"
            )}>
                <div className="flex items-center gap-2">
                    <span className={cn("size-2.5 rounded-full",
                        col.color === 'red' ? "bg-red-500" :
                            col.color === 'amber' ? "bg-amber-500" :
                                col.color === 'blue' ? "bg-blue-500" :
                                    col.color === 'orange' ? "bg-orange-500" :
                                        "bg-green-500"
                    )}></span>
                    <h3 id={`kanban-column-${col.id}`} className={cn("font-bold text-sm uppercase tracking-wide",
                        col.color === 'red' ? "text-red-900 dark:text-red-200" :
                            col.color === 'amber' ? "text-amber-900 dark:text-amber-200" :
                                col.color === 'blue' ? "text-blue-900 dark:text-blue-200" :
                                    col.color === 'orange' ? "text-orange-900 dark:text-orange-200" :
                                        "text-green-900 dark:text-green-200"
                    )}>{col.title}</h3>
                </div>
                <span className={cn("text-xs font-bold px-2 py-0.5 rounded",
                    col.color === 'red' ? "bg-red-200 dark:bg-red-800 text-red-800 dark:text-red-200" :
                        col.color === 'amber' ? "bg-amber-200 dark:bg-amber-800 text-amber-800 dark:text-amber-200" :
                            col.color === 'blue' ? "bg-blue-200 dark:bg-blue-800 text-blue-800 dark:text-blue-200" :
                                col.color === 'orange' ? "bg-orange-200 dark:bg-orange-800 text-orange-800 dark:text-orange-200" :
                                    "bg-green-200 dark:bg-green-800 text-green-800 dark:text-green-200"
                )}>
                    {columnOrders.length}
                </span>
            </div>

            <div
                className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3 pb-28"
                tabIndex={0}
                aria-label={`Pedidos em ${col.title}`}
            >
                {columnOrders.map((order) => (
                    <OrderCard
                        key={order.id}
                        order={order}
                        columnId={col.id}
                        onOpenPrintModal={onOpenPrintModal}
                        onMoveOrder={onMoveOrder}
                        onDriverAssigned={onDriverAssigned}
                        onRegisterCustomer={onRegisterCustomer}
                        onOpenDetails={onOpenDetails}
                        onCheckPix={onCheckPix}
                        onCancelOrder={onCancelOrder}
                        onEditOrder={onEditOrder}
                        isSelected={selectedOrderId === order.id}
                        onSelect={() => onSelectOrder?.(order.id)}
                    />
                ))}
            </div>
        </section>
    );
}
