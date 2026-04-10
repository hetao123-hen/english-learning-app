import {
  Button,
  Card,
  CardHeader,
  Checkbox,
  Input,
  Text,
  makeStyles,
} from "@fluentui/react-components";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { api } from "../lib/tauriApi";
import { useAppStore } from "../store/useAppStore";

const useStyles = makeStyles({
  root: { display: "grid", gap: "16px" },
  tools: { display: "grid", gap: "10px", gridTemplateColumns: "2fr 1fr auto" },
  group: { display: "grid", gap: "8px", marginBottom: "12px" },
});

export function VocabularyPage() {
  const classes = useStyles();
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [selected, setSelected] = useState<Record<number, string>>({});
  const setSelectedWords = useAppStore((state) => state.setSelectedWords);
  const setPage = useAppStore((state) => state.setPage);

  const vocabularyQuery = useQuery({
    queryKey: ["vocabulary", date, query],
    queryFn: () => api.listVocabulary({ date: date || null, query: query || null }),
  });

  const selectedWords = useMemo(() => Object.values(selected), [selected]);

  return (
    <div className={classes.root}>
      <Card>
        <CardHeader header={<Text weight="semibold">我的词库</Text>} />
        <div className={classes.tools}>
          <Input
            placeholder="搜索单词"
            value={query}
            onChange={(_, data) => setQuery(data.value)}
          />
          <Input type="date" value={date} onChange={(_, data) => setDate(data.value)} />
          <Button onClick={() => vocabularyQuery.refetch()}>刷新</Button>
        </div>
      </Card>

      <Card>
        <CardHeader header={<Text weight="semibold">按日归档</Text>} />
        {vocabularyQuery.data?.groups.map((group) => (
          <div key={group.date} className={classes.group}>
            <Text weight="semibold">{group.date}</Text>
            {group.words.map((item) => (
              <Checkbox
                key={item.id}
                label={`${item.word}${item.is_learned ? " (已学)" : ""}`}
                checked={selected[item.id] !== undefined}
                onChange={(_, data) => {
                  setSelected((prev) => {
                    const next = { ...prev };
                    if (data.checked) next[item.id] = item.word;
                    else delete next[item.id];
                    return next;
                  });
                }}
              />
            ))}
          </div>
        ))}
        <Button
          appearance="primary"
          disabled={!selectedWords.length}
          onClick={() => {
            setSelectedWords(selectedWords);
            setPage("learning");
          }}
        >
          学习选中词（{selectedWords.length}）
        </Button>
      </Card>
    </div>
  );
}

