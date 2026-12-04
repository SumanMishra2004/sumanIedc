"use client"

import * as React from "react"
import { Download, ExternalLink, Loader2, ShieldCheck, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { BillStatus, BillType, UserRole } from "@prisma/client"
import { format } from "date-fns"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

import { GrantInBill } from "@/types/grant-in"
import { deleteBill, updateBillStatus } from "@/lib/research/grant-in"
import { BillUploadDialog } from "./BillUploadDialog"
import { BillStatusDialog } from "./BillStatusDialog"

interface BillsSectionProps {
  bills: GrantInBill[]
  grantId: string
  userRole: UserRole
  currentUserId: string
  /** True if current user is PI or Co-PI of this grant */
  isPiOrCoPi: boolean
  /** True if current user is any faculty/student member of this grant */
  isMember: boolean
  onBillsChange: () => void
}

const BILL_TYPE_LABELS: Record<BillType, string> = {
  REGISTRATION: "Registration",
  TRAVEL: "Travel",
  ACCOMMODATION: "Accommodation",
  HARDWARE: "Hardware",
  SUBSCRIPTION: "Subscription",
  OTHER: "Other",
}

const BILL_STATUS_CONFIG: Record<BillStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  PENDING: { label: "Pending", variant: "secondary" },
  ACCEPTED: { label: "Accepted", variant: "default" },
  REJECTED: { label: "Rejected", variant: "destructive" },
  PAID: { label: "Paid", variant: "outline" },
}

export function BillsSection({
  bills,
  grantId,
  userRole,
  currentUserId,
  isPiOrCoPi,
  isMember,
  onBillsChange,
}: BillsSectionProps) {
  const [uploadOpen, setUploadOpen] = React.useState(false)
  const [previousBillId, setPreviousBillId] = React.useState<string>()
  const [reviewBillId, setReviewBillId] = React.useState<string | null>(null)
  const [deletingId, setDeletingId] = React.useState<string | null>(null)

  const [payingId, setPayingId] = React.useState<string | null>(null)
  const isAdmin = userRole === UserRole.ADMIN || userRole === UserRole.SUPERADMIN
  const canUpload = isAdmin || isMember
  const canReviewBills = isAdmin
  const canDownloadMaster = userRole !== UserRole.STUDENT

  const canDeleteBill = (bill: GrantInBill) => {
    const isUploader = bill.userId === currentUserId
    if (bill.billStatus === BillStatus.PENDING) {
      return isUploader && (userRole === UserRole.STUDENT || userRole === UserRole.FACULTY)
    }
    // ACCEPTED / PAID bills need higher auth
    return false
  }

  const handleDelete = async (bill: GrantInBill) => {
    if (!confirm("Delete this bill? This cannot be undone.")) return
    setDeletingId(bill.id)
    try {
      const result = await deleteBill(grantId, bill.id)
      if (result.error) {
        toast.error(result.error)
      } else {
        toast.success("Bill deleted")
        onBillsChange()
      }
    } catch {
      toast.error("Failed to delete bill")
    } finally {
      setDeletingId(null)
    }
  }

  const regularBills = bills.filter((b) => !b.isMasterPdf)
  const masterPdf = bills.find((b) => b.isMasterPdf)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
            Bills & Expenses
          </h4>
          <Badge variant="outline">{regularBills.length}</Badge>
        </div>
        <div className="flex items-center gap-2">
          {canDownloadMaster && masterPdf?.fileUrl && (
            <Button variant="outline" size="sm" asChild>
              <a href={masterPdf.fileUrl} download target="_blank" rel="noopener noreferrer">
                <Download className="mr-1 h-3.5 w-3.5" />
                Download Master PDF
              </a>
            </Button>
          )}
          {canUpload && (
            <Button size="sm" onClick={() => { setPreviousBillId(undefined); setUploadOpen(true) }}>
              <Upload className="mr-1 h-3.5 w-3.5" />
              Upload Bill
            </Button>
          )}
        </div>
      </div>

      {regularBills.length === 0 ? (
        <div className="p-6 border border-dashed rounded-lg text-center text-sm text-muted-foreground">
          No bills uploaded yet.
          {canUpload && ' Click "Upload Bill" to add the first expense.'}
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto scrollbar-gradient">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Type</TableHead>
                <TableHead>Amount</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Uploaded By</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {regularBills.map((bill) => {
                const statusCfg = BILL_STATUS_CONFIG[bill.billStatus]
                return (
                  <TableRow key={bill.id}>
                    <TableCell>
                      <Badge variant="outline" className="text-xs capitalize">
                        {bill.billType === BillType.OTHER && bill.customBillType
                          ? bill.customBillType
                          : BILL_TYPE_LABELS[bill.billType]}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-medium text-emerald-600">
                      {bill.amount != null
                        ? new Intl.NumberFormat("en-IN", {
                            style: "currency",
                            currency: "INR",
                            maximumFractionDigits: 0,
                          }).format(bill.amount)
                        : "—"}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {format(new Date(bill.billDate), "dd MMM yyyy")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={statusCfg.variant} className="text-xs">
                        {statusCfg.label}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Avatar className="h-6 w-6">
                          <AvatarImage src={bill.user?.image || undefined} />
                          <AvatarFallback className="text-[10px]">
                            {bill.user?.name?.charAt(0) || "U"}
                          </AvatarFallback>
                        </Avatar>
                        <span className="text-sm truncate max-w-[100px]">
                          {bill.user?.name || "Unknown"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {bill.fileUrl && (
                          <Button variant="ghost" size="sm" asChild>
                            <a
                              href={bill.fileUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="View file"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </Button>
                        )}
                        {canReviewBills && bill.userId !== currentUserId &&
                          bill.billStatus === BillStatus.PENDING && (
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Review bill"
                              onClick={() => setReviewBillId(bill.id)}
                            >
                              <ShieldCheck className="h-3.5 w-3.5 text-blue-500" />
                            </Button>
                          )}
                        {isAdmin && bill.userId !== currentUserId && bill.billStatus === BillStatus.ACCEPTED && (
                          <Button variant="outline" size="sm" disabled={payingId !== null} onClick={async () => {
                            if (!confirm("Mark this accepted bill as paid?")) return
                            setPayingId(bill.id)
                            try {
                              const result = await updateBillStatus(grantId, bill.id, "PAY")
                              if (result.error) toast.error(result.error)
                              else { toast.success("Bill marked as paid"); onBillsChange() }
                            } finally { setPayingId(null) }
                          }}>Mark paid</Button>
                        )}
                        {bill.billStatus === BillStatus.REJECTED && <span className="text-sm">{bill.rejectionReason}</span>}
                        {userRole === UserRole.SUPERADMIN && bill.userId !== currentUserId && (bill.billStatus === BillStatus.ACCEPTED || bill.billStatus === BillStatus.REJECTED) &&
                          <Button size="sm" variant="outline" onClick={async () => {
                            const reason = window.prompt("Reason for reopening the financial review")?.trim()
                            if (!reason) return
                            const r = await fetch(`/api/research/grant-in/${grantId}/bills/${bill.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "REOPEN", reason }) })
                            if (r.ok) onBillsChange(); else toast.error("Could not reopen this bill")
                          }}>Reopen review</Button>}
                        {bill.userId === currentUserId && bill.billStatus === BillStatus.REJECTED && canUpload &&
                          <Button variant="outline" size="sm" onClick={() => { setPreviousBillId(bill.id); setUploadOpen(true) }}>Resubmit</Button>}
                        {canDeleteBill(bill) && <Button variant="outline" size="sm" onClick={async () => {
                          const amount = window.prompt("Correct pending bill amount", String(bill.amount ?? 0))?.trim()
                          if (!amount) return
                          const r = await fetch(`/api/research/grant-in/${grantId}/bills/${bill.id}`, {
                            method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: Number(amount) }) })
                          if (r.ok) onBillsChange(); else toast.error("Could not update this pending claim")
                        }}>Edit amount</Button>}
                        {canDeleteBill(bill) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Delete bill"
                            onClick={() => handleDelete(bill)}
                            disabled={deletingId === bill.id}
                          >
                            {deletingId === bill.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5 text-destructive" />
                            )}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <BillUploadDialog
        previousBillId={previousBillId}
        grantId={grantId}
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        onSuccess={onBillsChange}
      />

      <BillStatusDialog
        grantId={grantId}
        billId={reviewBillId}
        open={!!reviewBillId}
        onOpenChange={(open) => !open && setReviewBillId(null)}
        onSuccess={onBillsChange}
      />
    </div>
  )
}
