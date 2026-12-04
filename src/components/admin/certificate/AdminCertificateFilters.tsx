"use client"

import { X, Filter } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { CertificateStatus } from "@prisma/client"

export interface CertificateFilterValues {
  startDate?:string;endDate?:string;offeredBy?:string;ownerRole?:string
  certificateStatus?: CertificateStatus
  isPublic?: boolean
}

interface AdminCertificateFiltersProps {
  filters: CertificateFilterValues
  onFilterChange: (key: keyof CertificateFilterValues, value: any) => void
  onClearFilters: () => void
}

const CERTIFICATE_STATUS_OPTIONS = [
  { value: "SUBMITTED", label: "Submitted" },
  { value: "UNDER_REVIEW", label: "Under Review" },
  { value: "APPROVED", label: "Approved" },
]

export default function AdminCertificateFilters({
  filters,
  onFilterChange,
  onClearFilters,
}: AdminCertificateFiltersProps) {
  const activeFilterCount = Object.values(filters).filter(
    (v) => v !== undefined && v !== ""
  ).length

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label>From <input className="border rounded bg-background" type="date" value={filters.startDate??""} onChange={e=>onFilterChange("startDate",e.target.value)}/></label>
      <label>Through <input className="border rounded bg-background" type="date" value={filters.endDate??""} onChange={e=>onFilterChange("endDate",e.target.value)}/></label>
      <label>Issuer <input className="border rounded bg-background" value={filters.offeredBy??""} onChange={e=>onFilterChange("offeredBy",e.target.value)}/></label>
      <label>Owner role <select className="border rounded bg-background" value={filters.ownerRole??""} onChange={e=>onFilterChange("ownerRole",e.target.value)}><option value="">All</option><option>FACULTY</option><option>STUDENT</option></select></label>
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Filter className="h-4 w-4" />
        <span>Filters</span>
        {activeFilterCount > 0 && (
          <Badge variant="secondary" className="h-5 px-1.5 text-xs">
            {activeFilterCount}
          </Badge>
        )}
      </div>

      <Select
        value={filters.certificateStatus ?? "all"}
        onValueChange={(value) =>
          onFilterChange("certificateStatus", value === "all" ? undefined : value)
        }
      >
        <SelectTrigger className="w-[180px] h-9">
          <SelectValue placeholder="Certificate Status" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Statuses</SelectItem>
          {CERTIFICATE_STATUS_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={filters.isPublic === undefined ? "all" : String(filters.isPublic)}
        onValueChange={(value) =>
          onFilterChange(
            "isPublic",
            value === "all" ? undefined : value === "true"
          )
        }
      >
        <SelectTrigger className="w-[150px] h-9">
          <SelectValue placeholder="Visibility" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All Visibilities</SelectItem>
          <SelectItem value="true">🌐 Public</SelectItem>
          <SelectItem value="false">🔒 Private</SelectItem>
        </SelectContent>
      </Select>

      {activeFilterCount > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onClearFilters}
          className="h-9 px-3 text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4 mr-1" />
          Clear All
        </Button>
      )}
    </div>
  )
}
