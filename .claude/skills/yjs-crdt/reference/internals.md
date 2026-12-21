# Yjs INTERNALS.md 요약

- 원문: https://github.com/yjs/yjs/blob/v13.6.29/INTERNALS.md (프로젝트 yjs 버전과 같은 태그)
- 원문 섹션: Yjs Internals, List items (Item Storage, Deletions), Transactions, Network protocol, Snapshots
- main 브랜치 문서는 v14 기준(ContentIds, IdSet 등)이라 용어가 다르다. 이 프로젝트는 v13이므로 위 태그를 기준으로 읽는다.

원문은 짧고(약 9,200자) 세부 알고리즘은 YATA 논문과 소스 코드로 넘긴다. 아래는 이 프로젝트에서 코드를 쓸 때 필요한 내용만 요약한 것이다.

---

## Yjs Internals (소개)

- Yjs는 YATA 논문을 바탕으로 한 CRDT다. 모든 것을 **리스트**로 다룬다.
  - Y.Array: 아이템의 리스트
  - Y.Text: 문자의 리스트 (연속된 문자는 아이템 하나로 묶을 수 있다)
  - Y.Map: **엔트리의 리스트**. 키마다 마지막으로 삽입된 엔트리를 쓰고, 같은 키의 나머지 엔트리는 삭제 처리한다.
- clientID는 문서마다 무작위로 정해지는 53비트 정수다.

**이 프로젝트에서의 의미**: Y.Map의 같은 키에 여러 사람이 동시에 `set`해도 값은 하나로 수렴한다. 순서·선택처럼 "하나만 있어야 하는 값"은 Y.Map에 두는 것이 안전하다.

---

## List items

- 리스트에 들어가는 모든 것은 `Item`(`src/structs/Item.js`)이고 `ID(clientID, clock)`로 식별된다.
  - clock은 0부터 시작하고 **insert할 때만** 증가한다. 삭제는 clock을 올리지 않는다.
- 각 Item은 삽입 시점의 앞 아이템 ID(`origin`)와 뒤 아이템 ID(`originRight`)를 기억한다.
- 여러 클라이언트가 같은 위치에 동시에 삽입하면 `Item#integrate()`가 `origin`, `originRight`를 이용해 모든 클라이언트에서 같은 순서가 되도록 정한다. 세부 규칙은 YATA 논문을 참고하라고만 되어 있다.

**이 프로젝트에서의 의미**: push는 항상 새 Item을 만든다. 같은 위젯 ID 문자열을 두 사람이 push하면, Yjs 입장에서는 ID가 다른 두 Item에 우연히 같은 값이 들어 있는 것이다. 그래서 둘 다 남는다.

### Item Storage

- Item은 문서 순서대로 이중 연결 리스트(`left`, `right`)를 이루고, `parent`로 부모 타입을 가리킨다.
- Struct store(`src/utils/StructStore.js`)는 클라이언트별로 Item을 삽입 순서대로 보관한다. 동기화할 때 빠진 Item을 찾는 데 쓴다.

### Deletions

- 삭제는 삽입과 별개인 상태 기반 CRDT다. Item의 `info` 비트필드에 "삭제됨" 플래그를 켠다.
- 삭제 시각, 삭제한 사용자는 기록하지 않고 clock도 올리지 않는다.
- GC가 켜져 있으면 삭제된 Item의 내용은 버리고 길이만 남긴다.
- 트랜잭션에서 삭제된 Item 목록(delete set)은 update 메시지에 함께 실린다.

**이 프로젝트에서의 의미**: 두 사람이 같은 아이템을 지우면 같은 플래그를 켤 뿐이라 한 번 지운 것과 같다. 반면 그 뒤에 각자 push한 아이템은 둘 다 남는다. 위젯 복제 버그가 정확히 이 조합이었다.

---

## Transactions

- 모든 변경은 트랜잭션(`src/utils/Transaction.js`) 안에서 일어난다.
- 트랜잭션은 변경을 모아 **원격 피어에도 한 번에(원자적으로) 적용**되게 한다.
- 로컬 트랜잭션이 끝나면 새로 삽입된 Item과 삭제된 Item을 담은 update 메시지 하나를 만든다.

**이 프로젝트에서의 의미**: `transact()`는 "내 변경이 반쯤만 보이는 일"을 막아 준다. 하지만 두 사람이 같은 상태를 보고 각자 만든 트랜잭션은 막거나 순서를 정하지 않고 그대로 병합한다. 그래서 `transact()`로 묶었다는 것이 동시 실행 안전성의 근거가 되지 않는다.

---

## Network protocol

- 네트워크 프로토콜은 Yjs 본체가 아니라 `y-protocols`에 있다. 이 프로젝트는 Hocuspocus가 담당한다.
- update: Item과 delete set을 인코딩한 `Uint8Array`. 문서가 바뀔 때마다 증분 update가 발생한다.
- state vector: `(client, clock)` 쌍의 집합. 상대의 state vector를 받아 상대에게 없는 Item만 담은 update를 만들어 보낸다.

**이 프로젝트에서의 의미**: 테스트에서 `Y.encodeStateAsUpdate`와 `Y.applyUpdate`로 이 과정을 그대로 흉내 낼 수 있다. 서버 없이도 동시 편집을 재현할 수 있는 이유다.

---

## Snapshots

- 스냅샷은 state vector와 delete set으로 문서의 특정 시점 상태를 나타낸다.
- 스냅샷으로 예전 상태를 복원하려면 GC를 꺼야 하며, 원문은 이 방식을 권장하지 않는다.

**이 프로젝트에서의 의미**: 현재 사용하지 않는다.

---

## 원문이 다루지 않는 것

아래 내용은 원문에 없다. 직접 실험한 결과는 `verified-behaviors.md`에 있다.

- Y.Map의 같은 키에 **동시에** set했을 때 어느 쪽이 이기는지 (원문은 "마지막 엔트리"라고만 한다)
- 이미 삭제된 아이템을 다시 삭제했을 때의 결과
- 아이템 이동(move)
