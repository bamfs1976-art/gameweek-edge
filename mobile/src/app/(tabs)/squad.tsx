import { useMemo } from 'react';
import { Lineup, Rating } from '../../components/Squad';
import { TeamForm } from '../../components/TeamForm';
import { Button, Card, Screen, Text, Waiting } from '../../components/ui';
import { useData } from '../../data/store';
import engine from '../../engine';

export default function Squad() {
  const { model, team, squad, error, forgetTeam } = useData();
  const rating = useMemo(() => (model && squad ? engine.squadRating(model.index, model.next, squad.picks) : null), [model, squad]);
  const change = <Button label="Change team" kind="quiet" onPress={forgetTeam} />;

  if (!team) return <Screen title="Squad"><TeamForm /></Screen>;
  if (!model || squad === undefined) return <Screen title="Squad" subtitle={team.name}><Waiting />{error ? change : null}</Screen>;
  if (!squad) {
    return (
      <Screen title="Squad" subtitle={team.name}>
        <Card>
          <Text variant="heading">Your squad is not published yet</Text>
          <Text color="text2">FPL shares a team after its first deadline has passed. Come back then to see your rating.</Text>
        </Card>
        {change}
      </Screen>
    );
  }
  return (
    <Screen title="Squad" subtitle={`${team.name}${model.gameweek ? ` · Gameweek ${model.gameweek}` : ''}`}>
      {model.gameweek && rating ? <Rating r={rating} /> : null}
      {model.gameweek && model.gameweek !== squad.gameweek ? (
        <Text variant="small" color="text2">This is your published Gameweek {squad.gameweek} team, forecast for Gameweek {model.gameweek}. FPL keeps newer transfers private until the deadline.</Text>
      ) : null}
      <Lineup picks={squad.picks.picks} model={model} />
      {change}
    </Screen>
  );
}
