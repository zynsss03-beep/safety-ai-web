"use client";
import { useState } from "react";
import { useData } from "@/lib/live";
import { FilterBar, WorkerTable, qs, type Filters } from "@/components/common";
import { Card, ErrorBox, Notice, PageHeader, SimBadge, Spinner } from "@/components/ui";

export default function WorkersPage() {
  const [f, setF] = useState<Filters>({ trade: "", zone: "", status: "", q: "", work_state: "" });
  const { data, error, loading, reload } = useData<any[]>(`/api/workers${qs(f)}`);
  return (
    <div>
      <PageHeader title="작업자 관리" desc="작업자 ID 또는 가명 기준으로 상태와 센서 연결을 확인합니다. 실명은 사용하지 않습니다." right={<SimBadge />} />
      <FilterBar f={f} set={setF} workState />
      <Card title={`작업자 목록 ${data ? `(${data.length}명)` : ""}`}>
        {loading && !data ? <Spinner /> : error && !data ? <ErrorBox error={error} onRetry={reload} /> : <WorkerTable workers={data || []} />}
      </Card>
      <div className="mt-4">
        <Notice>수집된 움직임 데이터는 위험징후 확인 목적으로만 사용하며, 작업자 평가·징계·생산성 감시 목적으로 전용하지 않습니다.</Notice>
      </div>
    </div>
  );
}
