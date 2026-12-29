'use client';

import {
  type Agent,
  AGENT_SORT_FIELDS,
  AgentSchema,
  CreateAgentRequestSchema,
} from '@lcs/contracts';
import type { z } from 'zod';

import { BuildingIcon, DocumentLinesIcon, MapPinIcon } from '../../../../components/icons';
import { ArchivedBadge, type Column } from '../../../../components/records/data-table';
import { TextAreaField, TextField } from '../../../../components/records/fields';
import { RecordWorkspace } from '../../../../components/records/record-workspace';
import styles from '../../../../components/records/records.module.css';
import { useHasPermission } from '../../../../lib/session/session-provider';

type FormIn = z.input<typeof CreateAgentRequestSchema>;
type FormOut = z.output<typeof CreateAgentRequestSchema>;

const COLUMNS: readonly Column<Agent>[] = [
  { key: 'code', header: 'Code', sortField: 'code', sortAs: 'newest', render: (row) => row.code },
  { key: 'name', header: 'Name', sortField: 'name', primary: true, render: (row) => row.name },
  { key: 'address', header: 'Address', render: (row) => row.address },
  {
    key: 'status',
    header: 'Status',
    render: (row) => <ArchivedBadge archivedAt={row.archivedAt} />,
  },
];

/** Client "New > Agent". Two active agents cannot share a name. */
export function AgentsScreen() {
  const canManage = useHasPermission('agents.manage');
  return (
    <RecordWorkspace<Agent, FormIn, FormOut>
      path="/agents"
      noun="agent"
      itemSchema={AgentSchema}
      canManage={canManage}
      columns={COLUMNS}
      card={(row) => ({
        leading: <BuildingIcon size={26} />,
        badge: <ArchivedBadge archivedAt={row.archivedAt} />,
        lines: [
          { label: 'Code', icon: <DocumentLinesIcon size={18} />, value: row.code },
          ...(row.address
            ? [{ label: 'Address', icon: <MapPinIcon size={18} />, value: row.address }]
            : []),
        ],
      })}
      searchLabel="Search by code, name or address"
      sortFields={AGENT_SORT_FIELDS}
      defaultSort={{ field: 'code', order: 'desc' }}
      formSchema={CreateAgentRequestSchema}
      fieldNames={['name', 'address']}
      emptyValues={() => ({ name: '', address: '' })}
      toFormValues={(row) => ({ name: row.name, address: row.address ?? '' })}
      toCreateBody={(values) => values}
      toUpdateBody={(values) => values}
      describe={(row) => `${row.code} ${row.name}`}
      renderFields={(form, { disabled, selected }) => (
        <>
          {selected ? (
            <div className={styles.field}>
              <span className="form-label">Agent code</span>
              <p>{selected.code}</p>
            </div>
          ) : null}
          <TextField
            form={form}
            name="name"
            label="Agent name"
            required
            maxLength={150}
            hint="Must be unique among active agents"
            disabled={disabled}
          />
          <TextAreaField
            form={form}
            name="address"
            label="Address"
            maxLength={300}
            wide
            disabled={disabled}
          />
        </>
      )}
    />
  );
}
