# Especificação de Segurança Firestore — CrediCell

## 1. Invariantes de Dados e Isolamento
1. **Isolamento Total por Proprietário (`storeUid == request.auth.uid`)**: Todos os documentos da loja e suas subcoleções residem em `/stores/{storeUid}/...` e exigem `request.auth != null && request.auth.token.email_verified == true && request.auth.uid == storeUid`, além de `ownerUid == request.auth.uid` em cada documento.
2. **Proibição de Dados Sensíveis em Claro**: Nenhum `passwordHash`, `recoveryKeyHash` ou senha SMTP em texto claro é armazenado no Firestore. A autenticação de conta e redefinição de senha ocorrem exclusivamente via Firebase Auth; a senha SMTP é criptografada pelo servidor antes de ser persistida em `/stores/{storeUid}/private/smtp`.
3. **Integridade Referencial e Atomicidade**:
   - Subcoleções (`devices`, `products`, `clients`, `contracts`, `installments`, `payments`, `auditLogs`, `emailLogs`) só podem ser criadas se o documento pai `/stores/{storeUid}` existir e pertencer ao mesmo `request.auth.uid`.
   - Um `contract` exige existência prévia de `client_id` e `device_id` pertencentes ao mesmo `storeUid`, e atualização atômica do estoque do aparelho em `batch`/`transaction` (`getAfter(...)` do aparelho com `stock_qty >= 0`).
   - Uma `installment` exige existência prévia do `contract_id` na mesma loja (`existsAfter` / `exists` no mesmo lote atômico).
   - Um `payment` exige existência do `installment_id` e `contract_id` na mesma loja.
4. **Integridade Temporal**: Todos os campos `createdAt` e `updatedAt` exigem estritamente `request.time` na criação, e `createdAt` + `ownerUid` são imutáveis após criação.
5. **Bloqueio de Estado Terminal e Imutabilidade**:
   - `payments`, `auditLogs` e `emailLogs` são imutáveis (`update` e `delete` sempre bloqueados).
   - `contracts` com `status == 'quitado'` e `installments` com `status == 'paga'` não podem mais ser alterados nem excluídos.
   - `contracts` jamais podem ser excluídos para preservar o histórico fiscal.
6. **Sem Strings JSON para Estruturas Aninhadas**: `emailPrefs` e `collectionTemplates` são mapas nativos validados campo a campo.

## 2. "Dirty Dozen" — 12 Payloads Adversariais (Todos devem falhar com `PERMISSION_DENIED`)
1. **Cross-Tenant Read/Write**: Usuário `uid_atacante` tentando ler ou escrever `/stores/uid_vitima/clients/1`.
2. **Unverified Email Bypass**: Usuário autenticado com `email_verified: false` tentando criar `/stores/{uid}` ou qualquer cliente/aparelho.
3. **Shadow Ghost Field**: Payload válido em `/stores/{uid}/clients/10` contendo um campo fantasma extra `{ isAdmin: true }` ou `{ role: 'superadmin' }`.
4. **Identity Spoofing**: Payload em `/stores/{uid}/devices/10` onde `ownerUid` é `"outro_uid"` diferente de `request.auth.uid`.
5. **Client Timestamp Forgery**: Criação de cliente ou pagamento enviando `createdAt: "2020-01-01T00:00:00Z"` ou timestamp diferente de `request.time`.
6. **ID Poisoning**: Criação ou leitura de documento usando ID acima de 128 chars ou com caracteres inválidos (`../admin`, espaços, `/` ou string de 1.5KB).
7. **Orphaned Contract Write**: Criação de `/stores/{uid}/contracts/55` apontando para `client_id` ou `device_id` inexistente na loja.
8. **Overpayment / Negative Price Poisoning**: Criação/atualização de aparelho com `cash_price: -50` ou parcela com `paid_amount > amount` ou `status: "hackeado"`.
9. **Terminal State Violation (Contract)**: Tentativa de alterar `total_client_pays` ou `status` de um contrato que já está com `status == "quitado"`.
10. **Terminal State Violation (Installment)**: Tentativa de alterar `paid_amount` ou reabrir uma parcela que já possui `status == "paga"`.
11. **Immutable Audit/Payment Tampering**: Tentativa de `update` ou `delete` em `/stores/{uid}/auditLogs/{id}`, `/stores/{uid}/payments/{id}` ou `/stores/{uid}/emailLogs/{id}`.
12. **Unscoped Collection Query / Global Fallback**: Tentativa de `list` em coleção não mapeada (`/admins`, `/users`, `/stores`) ou `list` em `/stores/{storeUid}/clients` sem filtro coerente de `ownerUid`.
