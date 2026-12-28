import AvailableTables from "@/libs/mysql/queryBuilder/types/AvailableTables";
import { assertIdentifier, buildConditions, escapeValue, WhereInput } from "@/libs/mysql/queryBuilder/sqlUtils";

// Every table bumps updated_at itself (ON UPDATE CURRENT_TIMESTAMP), so no table is listed here
const TOUCH_UPDATED_AT: string[] = []

/**
 * UPDATE <table> SET ... WHERE <a = x AND b = y>
 *
 * `where` is a plain column map (`{ id: 5 }`) or a raw SQL condition string.
 * An empty `where` throws, so a mistake can never update every row.
 */
const UpdateData = (
  tableName: AvailableTables,
  values: { [key: string]: any } | string,
  where: WhereInput | string
) => {
  const valueSet = typeof values == 'string' ? values : Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${assertIdentifier(key)} = ${escapeValue(value)}`)
    .join(", ");

  if (!valueSet) throw { status: 500, message: 'UpdateData requires at least one value' }

  const whereSet = typeof where == "string" ? where : buildConditions(where)
  if (!whereSet.trim()) throw { status: 500, message: 'UpdateData requires a WHERE condition' }

  const touch = (TOUCH_UPDATED_AT as string[]).includes(tableName) ? ', updated_at = CURRENT_TIMESTAMP' : ''

  return `
        UPDATE ${tableName}
        SET ${valueSet}${touch}
        WHERE ${whereSet}
    `;
};

export default UpdateData;
