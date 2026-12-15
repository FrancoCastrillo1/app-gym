import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtKg } from '../api'

// Gráfico de una sola serie (rojo), con tooltip y línea de referencia opcional (meta).
export default function LineChartCard({ data, dataKey, unit = 'kg', reference, referenceLabel }) {
  if (!data?.length) return <p className="muted">Todavía no hay datos para graficar.</p>
  const values = data.map((d) => d[dataKey])
  if (reference !== undefined) values.push(reference)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pad = Math.max(1, (max - min) * 0.15)
  return (
    <div className="chart" role="img" aria-label="Gráfico de progreso">
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 12, right: 16, left: -12, bottom: 0 }}>
          <CartesianGrid stroke="#eee" vertical={false} />
          <XAxis dataKey="date" tickFormatter={(d) => fmtDate(d)} tick={{ fontSize: 11, fill: '#777' }}
            axisLine={{ stroke: '#ddd' }} tickLine={false} minTickGap={20} />
          <YAxis domain={[Math.floor(min - pad), Math.ceil(max + pad)]} tick={{ fontSize: 11, fill: '#777' }}
            axisLine={false} tickLine={false} width={44} />
          <Tooltip
            formatter={(v) => [`${fmtKg(v)} ${unit}`, '']}
            labelFormatter={(d) => fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}
            separator=""
            contentStyle={{ borderRadius: 10, border: '1px solid #eee', fontSize: 13 }}
            cursor={{ stroke: '#d7263d', strokeOpacity: 0.3 }}
          />
          {reference !== undefined && (
            <ReferenceLine y={reference} stroke="#555" strokeDasharray="4 4"
              label={{ value: referenceLabel, position: 'insideTopRight', fontSize: 11, fill: '#555' }} />
          )}
          <Line type="monotone" dataKey={dataKey} stroke="#d7263d" strokeWidth={2}
            dot={{ r: 4, fill: '#d7263d', stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 6 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
